import { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Camera,
  ImagePlus,
  Loader2,
  ArrowLeft,
  Check,
  X,
  AlertTriangle,
  Minus,
  Plus,
} from 'lucide-react';
import { CameraCaptureModal } from '../components/CameraCaptureModal';
import { supabase } from '@/shared/utils/supabase';
import { useQueryClient } from '@tanstack/react-query';
import { useNutritionStore } from '../store/nutritionStore';
import { useAuthSession } from '@/router/useAuthSession';
import { mealService } from '../services/mealService';
import { onMealSaved } from '../utils/mealSync';
import { getKolkataDateString } from '@/shared/utils/timezone';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { analytics } from '@/shared/utils/analytics';
import { useQuery } from '@tanstack/react-query';
import { profileService } from '@/features/profile/services/profileService';

type ItemSource = 'kb' | 'ai_estimate';

interface PhotoMealItem {
  food_name: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  source: ItemSource;
  confidence: number;
  assumption: string | null;
  variant_label: string | null;
  oil_grams: number | null;
}

interface PhotoMealResponse {
  items: PhotoMealItem[];
  totals: { kcal: number; protein: number; fat: number; carbs: number; fiber: number };
  overall_confidence: number;
  assumptions: string[];
  notes: string[];
  source: 'photo';
  models_tried: string[];
  request_id: string;
}

type Stage = 'capture' | 'analyzing' | 'review' | 'error';

async function compressImageToBase64(
  file: File,
  maxDim = 1024,
  quality = 0.7,
): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.drawImage(bitmap, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return dataUrl.split(',')[1];
}

// Rescale all macros on a row to a new grams value. Arithmetic — no AI,
// no resolver round-trip. The resolver already ran on the server; we only
// shift numbers proportionally, which is exactly "recompute macros through
// the resolver, not the AI."
function rescaleItemToGrams(item: PhotoMealItem, newGrams: number): PhotoMealItem {
  if (item.grams <= 0 || newGrams <= 0) return item;
  const factor = newGrams / item.grams;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    ...item,
    grams: Math.round(newGrams),
    kcal: Math.round(item.kcal * factor),
    protein: round1(item.protein * factor),
    fat: round1(item.fat * factor),
    carbs: round1(item.carbs * factor),
    fiber: round1(item.fiber * factor),
  };
}

function sumItems(items: PhotoMealItem[]) {
  const t = items.reduce(
    (acc, it) => {
      acc.kcal += it.kcal;
      acc.protein += it.protein;
      acc.fat += it.fat;
      acc.carbs += it.carbs;
      acc.fiber += it.fiber;
      return acc;
    },
    { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 },
  );
  t.kcal = Math.round(t.kcal);
  t.protein = Math.round(t.protein * 10) / 10;
  t.fat = Math.round(t.fat * 10) / 10;
  t.carbs = Math.round(t.carbs * 10) / 10;
  t.fiber = Math.round(t.fiber * 10) / 10;
  return t;
}

export function PhotoMealPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { session } = useAuthSession();
  const isGuest = session?.user?.is_anonymous === true;
  const selectedMealSlot = useNutritionStore(s => s.selectedMealSlot);

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: () => profileService.getProfile(),
  });

  const captureInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>('capture');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<PhotoMealResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);

  // Coarse pointer ≈ touch device. Used to decide whether "Take photo" opens
  // the native capture input (mobile) or the desktop camera modal.
  const isCoarsePointer = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(pointer: coarse)').matches;
  }, []);

  // Revoke the previous preview URL when a new one replaces it, or on unmount.
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const liveTotals = useMemo(() => sumItems(result?.items ?? []), [result]);
  const liveConfidence = useMemo(() => {
    if (!result) return 0;
    const perItem = result.items.length > 0
      ? Math.min(...result.items.map((it) => it.confidence))
      : 0;
    return Math.min(result.overall_confidence, perItem);
  }, [result]);

  const showGuestBlock = () => {
    toast({
      type: 'warning',
      message: 'Sign in to use photo scan. You can keep logging manually as a guest.',
      duration: 5000,
    });
  };

  const openCamera = () => {
    if (isGuest) {
      showGuestBlock();
      return;
    }
    if (isCoarsePointer) {
      // Mobile: native camera via capture="environment".
      captureInputRef.current?.click();
    } else {
      // Desktop: `capture` is ignored by most desktop browsers, so we show
      // a live camera modal that uses getUserMedia.
      setIsCameraModalOpen(true);
    }
  };

  const openLibrary = () => {
    if (isGuest) {
      showGuestBlock();
      return;
    }
    libraryInputRef.current?.click();
  };

  const processFile = useCallback(
    async (file: File) => {
      const objectUrl = URL.createObjectURL(file);
      setPreviewUrl(objectUrl);
      setStage('analyzing');
      setErrorMessage(null);

      try {
        const base64 = await compressImageToBase64(file);

        const { data, error } = await supabase.functions.invoke('parse-meal-photo', {
          body: {
            image_base64: base64,
            image_mime: 'image/jpeg',
            meal_type: selectedMealSlot ?? 'unspecified',
            dietary_preference: profile?.dietary_preference ?? 'unspecified',
          },
        });

        if (error) {
          let message = 'Photo analysis failed. Try again or type your meal.';
          const ctx = (error as { context?: Response }).context;
          if (ctx && typeof ctx.json === 'function') {
            try {
              const body = await ctx.json();
              if (body?.error) message = body.error;
            } catch { /* ignore */ }
          }
          throw new Error(message);
        }

        if (!data || !Array.isArray((data as PhotoMealResponse).items)) {
          throw new Error('Photo analysis returned an unexpected response.');
        }

        analytics.trackEvent('Photo Meal Parsed', {
          confidence: (data as PhotoMealResponse).overall_confidence,
          item_count: (data as PhotoMealResponse).items.length,
          ai_estimate_count: (data as PhotoMealResponse).items.filter(
            (it) => it.source === 'ai_estimate',
          ).length,
        });

        setResult(data as PhotoMealResponse);
        setStage('review');
        haptics.success();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Something went wrong.';
        setErrorMessage(message);
        setStage('error');
        analytics.trackEvent('Photo Meal Parse Failure', { error: message });
      }
    },
    [profile?.dietary_preference, selectedMealSlot],
  );

  // Both hidden file inputs (capture on mobile, library on any device) hand
  // their File to the same processFile — the parse flow is unchanged.
  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void processFile(file);
    },
    [processFile],
  );

  // The desktop camera modal hands its File to the same processFile.
  const handleCameraCapture = useCallback(
    (file: File) => {
      void processFile(file);
    },
    [processFile],
  );

  const updateGrams = (index: number, grams: number) => {
    if (!result) return;
    if (!Number.isFinite(grams) || grams <= 0) return;
    const updated = [...result.items];
    updated[index] = rescaleItemToGrams(updated[index], grams);
    setResult({ ...result, items: updated });
  };

  const removeItem = (index: number) => {
    if (!result) return;
    const updated = result.items.filter((_, i) => i !== index);
    setResult({ ...result, items: updated });
    haptics.tap();
  };

  const handleConfirm = async () => {
    if (!result || result.items.length === 0) return;
    setIsSaving(true);
    const dateKey = getKolkataDateString();
    const mealText = result.items.map((it) => it.food_name).join(', ');

    try {
      await mealService.addMeal({
        meal_text: mealText,
        calories: liveTotals.kcal,
        protein: liveTotals.protein,
        fat: liveTotals.fat,
        carbs: liveTotals.carbs,
        fiber: liveTotals.fiber,
        meal_time: new Date().toISOString(),
        meal_slot: selectedMealSlot ?? 'snack',
        tip: mealText,
        meal_source: 'ai',
        client_token: crypto.randomUUID(),
      } as any);

      haptics.success();
      analytics.trackEvent('Meal Logged', {
        auto: false,
        source: 'photo',
        calories: liveTotals.kcal,
      });

      await queryClient.invalidateQueries({ queryKey: ['meals', 'date', dateKey] });
      await onMealSaved(dateKey);

      toast({
        type: 'success',
        message: `Logged ✓ ${liveTotals.kcal} kcal · ${liveTotals.protein}g pro`,
        duration: 3000,
      });

      navigate('/meals');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save meal.';
      toast({ type: 'error', message, duration: 4000 });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    setStage('capture');
    setPreviewUrl(null);
    setResult(null);
    setErrorMessage(null);
  };

  const handleGoBack = () => {
    if (stage === 'review' || stage === 'error') {
      handleCancel();
      return;
    }
    navigate('/meals');
  };

  return (
    <div className="screen-container screen-enter">
      {/* Mobile-only: opens the OS camera via capture="environment". */}
      <input
        ref={captureInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleInputChange}
        style={{ display: 'none' }}
        aria-hidden="true"
      />
      {/* Any device: standard file picker, no capture. */}
      <input
        ref={libraryInputRef}
        type="file"
        accept="image/*"
        onChange={handleInputChange}
        style={{ display: 'none' }}
        aria-hidden="true"
      />

      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleGoBack}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] active:scale-95 transition-all"
            aria-label="Back"
          >
            <ArrowLeft size={18} className="text-white" />
          </button>
          <div className="flex flex-col">
            <h2 className="text-[24px] font-semibold text-white tracking-tight">
              Photo Meal
            </h2>
            <div className="text-[13px] font-medium text-[rgba(235,235,245,0.5)] mt-0.5">
              Snap it — I identify the dishes
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {stage === 'capture' && (
          <motion.div
            key="capture"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={openCamera}
                className="rounded-3xl border-2 border-dashed border-[#A855F7]/30 bg-[rgba(168,85,247,0.04)] hover:bg-[rgba(168,85,247,0.08)] active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-3 p-6 min-h-[200px]"
                aria-label="Take a photo with the camera"
              >
                <span className="w-14 h-14 rounded-full bg-[rgba(168,85,247,0.15)] flex items-center justify-center">
                  <Camera size={24} className="text-[#A855F7]" strokeWidth={2.2} />
                </span>
                <div className="text-center">
                  <div className="text-[15px] font-semibold text-white mb-1">
                    Take a photo
                  </div>
                  <div className="text-[12px] text-zinc-500">
                    {isCoarsePointer ? 'Opens the camera' : 'Opens a live camera'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={openLibrary}
                className="rounded-3xl border-2 border-dashed border-[rgba(255,255,255,0.15)] bg-[rgba(255,255,255,0.02)] hover:bg-[rgba(255,255,255,0.05)] active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-3 p-6 min-h-[200px]"
                aria-label="Choose a photo from your library"
              >
                <span className="w-14 h-14 rounded-full bg-[rgba(255,255,255,0.06)] flex items-center justify-center">
                  <ImagePlus size={24} className="text-white" strokeWidth={2.2} />
                </span>
                <div className="text-center">
                  <div className="text-[15px] font-semibold text-white mb-1">
                    Choose from library
                  </div>
                  <div className="text-[12px] text-zinc-500">
                    Pick an existing photo
                  </div>
                </div>
              </button>
            </div>

            <div className="mt-6 rounded-2xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-4">
              <div className="text-[12px] font-semibold uppercase tracking-widest text-zinc-500 mb-2">
                Tips for best results
              </div>
              <ul className="text-[13px] text-zinc-400 leading-relaxed space-y-1">
                <li>• Include the whole plate in the frame</li>
                <li>• Good lighting, no shadows on the food</li>
                <li>• Each dish should be visible separately</li>
              </ul>
            </div>
          </motion.div>
        )}

        {stage === 'analyzing' && (
          <motion.div
            key="analyzing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex flex-col items-center justify-center py-16"
          >
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Meal preview"
                className="w-full max-w-[320px] rounded-2xl mb-6 opacity-80"
              />
            )}
            <div className="flex items-center gap-2 text-white">
              <Loader2 size={20} className="animate-spin text-[#A855F7]" />
              <span className="text-[15px]">Analyzing your photo…</span>
            </div>
            <div className="text-[12px] text-zinc-500 mt-2">
              Usually 5–15 seconds
            </div>
          </motion.div>
        )}

        {stage === 'review' && result && (
          <motion.div
            key="review"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="flex flex-col gap-4 pb-8"
          >
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Meal preview"
                className="w-full max-h-[220px] object-cover rounded-2xl"
              />
            )}

            {liveConfidence < 60 && (
              <div className="flex items-start gap-2 rounded-xl border border-[rgba(255,179,71,0.25)] bg-[rgba(255,179,71,0.08)] p-3 text-[13px] text-[#FFB347]">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>
                  Low confidence from the photo ({liveConfidence}%). Please review
                  each item and adjust grams if needed.
                </span>
              </div>
            )}

            {result.items.length === 0 ? (
              <div className="rounded-2xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-6 text-center">
                <div className="text-[15px] font-semibold text-white mb-1">
                  No dishes detected
                </div>
                <div className="text-[13px] text-zinc-500">
                  Try another photo or type your meal.
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {result.items.map((item, i) => (
                  <ItemRow
                    key={`${item.food_name}-${i}`}
                    item={item}
                    onGramsChange={(grams) => updateGrams(i, grams)}
                    onRemove={() => removeItem(i)}
                  />
                ))}
              </div>
            )}

            {result.assumptions.length > 0 && (
              <div className="rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.03)] p-4">
                <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-2">
                  Assumed
                </div>
                <ul className="flex flex-col gap-1">
                  {result.assumptions.map((a, i) => (
                    <li
                      key={i}
                      className="text-[12px] text-zinc-300 leading-snug flex items-start gap-1.5"
                    >
                      <span className="text-zinc-500 mt-0.5">•</span>
                      <span>{a}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.notes.length > 0 && (
              <div className="rounded-2xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-3 text-[12px] text-zinc-400 italic">
                {result.notes.join(' · ')}
              </div>
            )}

            {result.items.length > 0 && (
              <div className="rounded-2xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-4">
                <div className="text-[12px] font-semibold uppercase tracking-widest text-zinc-500 mb-3">
                  Totals
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {[
                    { label: 'Kcal', val: liveTotals.kcal, color: '#FF4D1C' },
                    { label: 'Protein', val: liveTotals.protein, unit: 'g', color: '#378ADD' },
                    { label: 'Fat', val: liveTotals.fat, unit: 'g', color: 'white' },
                    { label: 'Carbs', val: liveTotals.carbs, unit: 'g', color: 'white' },
                  ].map((m) => (
                    <div key={m.label} className="text-center">
                      <div
                        className="text-[16px] font-bold tracking-tight"
                        style={{ color: m.color }}
                      >
                        {Math.round(m.val)}
                        {m.unit && <span className="text-[12px]">{m.unit}</span>}
                      </div>
                      <div className="text-[10px] text-[rgba(235,235,245,0.5)] uppercase tracking-widest mt-0.5 font-medium">
                        {m.label}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={handleConfirm}
                disabled={isSaving || result.items.length === 0}
                className="w-full min-h-[48px] bg-[#D4FF00] text-black font-bold rounded-2xl text-[15px] active:scale-[0.99] transition-transform flex items-center justify-center gap-2 disabled:opacity-40"
              >
                <Check size={18} strokeWidth={2.5} />
                {isSaving ? 'Saving…' : 'Confirm & Log'}
              </button>
              <button
                type="button"
                onClick={handleCancel}
                disabled={isSaving}
                className="w-full min-h-[44px] bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] text-white font-semibold rounded-2xl text-[13px] transition-colors disabled:opacity-40"
              >
                Discard
              </button>
            </div>
          </motion.div>
        )}

        {stage === 'error' && (
          <motion.div
            key="error"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="flex flex-col items-center text-center py-12 px-6"
          >
            <div className="w-16 h-16 rounded-full bg-[rgba(255,77,28,0.12)] flex items-center justify-center mb-4">
              <AlertTriangle size={28} className="text-[#FF4D1C]" />
            </div>
            <div className="text-[16px] font-semibold text-white mb-2">
              Couldn't analyze the photo
            </div>
            <div className="text-[13px] text-zinc-400 mb-6 max-w-[320px]">
              {errorMessage ?? 'Something went wrong.'}
            </div>
            <div className="flex flex-col gap-2 w-full max-w-[320px]">
              <button
                type="button"
                onClick={handleCancel}
                className="w-full min-h-[48px] bg-[#D4FF00] text-black font-bold rounded-2xl text-[15px] active:scale-[0.99] transition-transform"
              >
                Try another photo
              </button>
              <button
                type="button"
                onClick={() => navigate('/meals')}
                className="w-full min-h-[44px] bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] text-white font-semibold rounded-2xl text-[13px] transition-colors"
              >
                Back to meals
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <CameraCaptureModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        onCapture={handleCameraCapture}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

interface ItemRowProps {
  item: PhotoMealItem;
  onGramsChange: (grams: number) => void;
  onRemove: () => void;
}

function ItemRow({ item, onGramsChange, onRemove }: ItemRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(item.grams));

  const commit = () => {
    const n = Number(draft);
    if (Number.isFinite(n) && n > 0) {
      onGramsChange(n);
    } else {
      setDraft(String(item.grams));
    }
    setEditing(false);
  };

  const adjust = (delta: number) => {
    const next = Math.max(1, item.grams + delta);
    onGramsChange(next);
    setDraft(String(next));
  };

  return (
    <div className="rounded-2xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-3">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-semibold text-white truncate">
              {item.food_name}
            </span>
            <span
              className={`text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full ${
                item.source === 'kb'
                  ? 'bg-[rgba(212,255,0,0.12)] text-[#D4FF00]'
                  : 'bg-[rgba(255,179,71,0.12)] text-[#FFB347]'
              }`}
            >
              {item.source === 'kb' ? 'KB' : 'Estimate'}
            </span>
          </div>
          {item.assumption && (
            <div className="text-[11px] text-zinc-500 mt-1 leading-snug">
              {item.assumption}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${item.food_name}`}
          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-zinc-500 hover:text-[#FF4D1C] hover:bg-[rgba(255,77,28,0.08)] transition-colors shrink-0"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1 rounded-full bg-[rgba(255,255,255,0.04)]">
          <button
            type="button"
            onClick={() => adjust(-10)}
            aria-label="Decrease grams"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-[rgba(255,255,255,0.06)] transition-colors"
          >
            <Minus size={12} />
          </button>
          {editing ? (
            <input
              type="number"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => e.key === 'Enter' && commit()}
              autoFocus
              className="w-14 bg-transparent text-white text-[13px] text-center tabular-nums focus:outline-none"
              aria-label="Grams"
            />
          ) : (
            <button
              type="button"
              onClick={() => { setDraft(String(item.grams)); setEditing(true); }}
              className="text-[13px] text-white tabular-nums min-w-[40px] text-center"
            >
              {item.grams} g
            </button>
          )}
          <button
            type="button"
            onClick={() => adjust(10)}
            aria-label="Increase grams"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-[rgba(255,255,255,0.06)] transition-colors"
          >
            <Plus size={12} />
          </button>
        </div>

        <div className="flex items-baseline gap-2 ml-auto">
          <span className="text-[14px] font-bold text-[#FF4D1C] tabular-nums">
            {item.kcal}
          </span>
          <span className="text-[10px] text-zinc-500">kcal</span>
          <span className="text-[12px] text-[#378ADD] font-semibold tabular-nums">
            {item.protein}g
          </span>
          <span className="text-[10px] text-zinc-500">pro</span>
        </div>
      </div>
    </div>
  );
}
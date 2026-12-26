import { motion } from 'motion/react';
import { cn } from '@/shared/utils/utils';
import { EASE_OUT } from '@/shared/motion/tokens';
import type { ChatMessage } from '@/app/store/chatStore';

function AiAvatar({ pulsing = false }: { pulsing?: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, ease: [...EASE_OUT] }}
      className={cn(
        'shrink-0 w-8 h-8 rounded-full flex items-center justify-center overflow-hidden',
        'bg-[rgba(10,10,12,0.65)] ring-1 ring-[rgba(212,255,0,0.30)]',
        'shadow-[0_0_10px_rgba(212,255,0,0.10)]',
        pulsing && 'ai-avatar-pulse',
      )}
      aria-hidden="true"
    >
      <img src="/LQ-64.png" alt="" className="w-full h-full object-contain" loading="eager" draggable={false} style={{ padding: 2 }} />
    </motion.div>
  );
}

export function ChatTurn({ message, index }: { message: ChatMessage; index: number }) {
  const isUser = message.role === 'user';
  return (
    <motion.div
      key={index}
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [...EASE_OUT] }}
      className={cn('flex w-full gap-2', isUser ? 'justify-end' : 'justify-start items-start')}
    >
      {!isUser && <AiAvatar />}
      <div
        className={cn(
          'relative p-[10px_14px] text-[13px] leading-snug',
          isUser
            ? 'bg-[rgba(212,255,0,0.12)] border-[0.5px] border-[rgba(212,255,0,0.2)] text-white rounded-[20px] rounded-tr-sm max-w-[85%]'
            : 'bg-[rgba(255,255,255,0.02)] border-[0.5px] border-[rgba(255,255,255,0.05)] text-[rgba(255,255,255,0.85)] rounded-[20px] rounded-tl-sm max-w-[85%]',
        )}
      >
        <div className="whitespace-pre-wrap">{message.text}</div>
        {message.data && (
          <div className="mt-[8px] flex flex-wrap gap-[6px]">
            <span className="text-[10px] bg-[rgba(255,77,28,0.12)] text-[#FF4D1C] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">~{message.data.calories} kcal</span>
            <span className="text-[10px] badge-lime px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">{message.data.protein}g pro</span>
            <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.6)] px-2 py-0.5 rounded-full font-semibold">{message.data.fat}g fat</span>
            <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.6)] px-2 py-0.5 rounded-full font-semibold">{message.data.carbs}g carb</span>
          </div>
        )}
      </div>
    </motion.div>
  );
}
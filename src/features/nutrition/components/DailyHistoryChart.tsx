import React, { useState, useEffect, useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface DailyHistoryChartProps {
  logs: {
    date: string;
    actual: number | null;
    target: number;
  }[];
  todayStr: string;
  startDateStr?: string;
  unit: string;
  type: "calorie" | "protein";
  hitTolerance?: number;
  targetOverride?: number;
}

export function DailyHistoryChart({ logs, todayStr, startDateStr, unit, type, hitTolerance, targetOverride }: DailyHistoryChartProps) {
  // 1. Sort logs and fill missing days
  const filledLogs = useMemo(() => {
    const sorted = [...logs].sort((a, b) => a.date.localeCompare(b.date));
    
    let startStr = startDateStr;
    if (!startStr) {
       startStr = sorted.length > 0 ? sorted[0].date : todayStr;
    }
    
    // Parse dates by explicitly splitting to avoid timezone shifts
    const [sY, sM, sD] = startStr.split('-').map(Number);
    let current = new Date(sY, sM - 1, sD);
    const [tY, tM, tD] = todayStr.split('-').map(Number);
    const today = new Date(tY, tM - 1, tD);
    
    const result = [];
    let i = 0;
    let dayNum = 1;
    let lastTarget = sorted.length > 0 ? sorted[0].target : 0;
    
    while (current <= today) {
      const year = current.getFullYear();
      const month = String(current.getMonth() + 1).padStart(2, '0');
      const day = String(current.getDate()).padStart(2, '0');
      const currentStr = `${year}-${month}-${day}`;
      
      // fast forward sorted index if it's behind currentStr
      while (i < sorted.length && sorted[i].date < currentStr) {
        lastTarget = sorted[i].target; // catch up target
        i++;
      }
      
      if (i < sorted.length && sorted[i].date === currentStr) {
        lastTarget = sorted[i].target;
        result.push({ ...sorted[i], dayNum });
        i++;
      } else {
        result.push({
          date: currentStr,
          actual: 0,
          target: lastTarget,
          dayNum
        });
      }
      
      current.setDate(current.getDate() + 1);
      dayNum++;
    }
    return result;
  }, [logs, todayStr, startDateStr]);

  const totalDays = filledLogs.length;
  const maxPage = Math.max(1, Math.ceil(totalDays / 7));
  const [currentPage, setCurrentPage] = useState(maxPage);

  // Auto-shift to latest page when total days increase
  useEffect(() => {
    setCurrentPage(maxPage);
  }, [maxPage]);

  const startIndex = (currentPage - 1) * 7;
  const pageData = filledLogs.slice(startIndex, startIndex + 7);
  
  const displayDays = Array.from({ length: 7 }).map((_, i) => pageData[i] || null);

  const validDays = displayDays.filter(d => d !== null);
  const currentTarget = targetOverride ?? (validDays.length > 0 ? validDays[validDays.length - 1].target : 0);
  
  const chartAreaHeight = 120;
  const maxVal = Math.max(...displayDays.map(d => (d && d.actual !== null) ? d.actual : 0), currentTarget * 1.2, 10);
  const targetLineBottom = (currentTarget / maxVal) * chartAreaHeight;

  return (
    <div className="glass-card p-[16px] mb-[24px]">
      {/* Header */}
      <div className="flex items-center justify-between mb-[16px]">
        <button 
          onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
          disabled={currentPage === 1}
          className={`w-[32px] h-[32px] rounded-lg border border-[rgba(255,255,255,0.06)] flex items-center justify-center ${currentPage === 1 ? 'opacity-30 cursor-not-allowed' : 'hover:bg-[rgba(255,255,255,0.03)] active:scale-95 transition-all'}`}
        >
          <ChevronLeft size={18} color="white" />
        </button>
        <div className="text-[18px] font-bold tracking-tight text-white">
          Days {startIndex + 1} – {startIndex + 7}
        </div>
        <button 
          onClick={() => setCurrentPage(p => Math.min(maxPage, p + 1))}
          disabled={currentPage === maxPage}
          className={`w-[32px] h-[32px] rounded-lg border border-[rgba(255,255,255,0.06)] flex items-center justify-center ${currentPage === maxPage ? 'opacity-30 cursor-not-allowed' : 'hover:bg-[rgba(255,255,255,0.03)] active:scale-95 transition-all'}`}
        >
          <ChevronRight size={18} color="white" />
        </button>
      </div>
      
      {/* Target top right */}
      <div className="flex justify-end mb-[24px]">
        <div className="text-[12px] font-semibold text-[rgba(235,235,245,0.5)] tracking-widest uppercase">
          Target: <span className="text-[#D4FF00] font-bold ml-1">{currentTarget} {unit}</span>
        </div>
      </div>

      {/* Chart Area */}
      <div className="relative flex items-end justify-between px-[10px] pb-[36px] mb-[16px]" style={{ height: `${chartAreaHeight + 36}px` }}>
        {/* Target dashed line */}
        <div 
          className="absolute left-0 right-0 border-t border-dashed border-[#D4FF00] opacity-50 z-0" 
          style={{ bottom: `${targetLineBottom + 36}px` }}
        />
        
        {displayDays.map((day, i) => {
          if (!day) return <div key={`empty-${i}`} className="w-[30px]" />;
          
          const isToday = day.date === todayStr;
          const hasData = day.actual !== null;
          
          let isSuccess = false;
          if (hasData) {
            const actualNum = day.actual as number;
            if (hitTolerance !== undefined) {
               isSuccess = Math.abs(actualNum - (targetOverride ?? day.target)) <= hitTolerance && actualNum > 0;
            } else if (type === "calorie") {
               isSuccess = actualNum <= day.target && actualNum > 0;
            } else {
               isSuccess = actualNum >= day.target && actualNum > 0;
            }
          }

          const barColor = isToday ? "#737373" : (isSuccess ? "#D4FF00" : "#FF4D1C");
          const heightPct = hasData ? Math.min(100, ((day.actual as number) / maxVal) * 100) : 0;
          
          const [y, m, d] = day.date.split("-");
          const formattedDate = `${parseInt(d)}/${parseInt(m)}`;
          
          return (
            <div key={day.date} className="relative z-10 flex flex-col items-center justify-end h-full w-[30px]">
              <div className="text-[11px] font-bold text-white mb-[6px] whitespace-nowrap tracking-tight">
                {Math.round(day.actual)}{isToday ? '*' : ''}
              </div>
              <div 
                style={{ height: `${heightPct}%`, backgroundColor: barColor }} 
                className="w-[20px] rounded-[6px] min-h-[4px] transition-all duration-500 ease-out"
              />
              <div className="absolute -bottom-[36px] flex flex-col items-center justify-start pt-1 h-[36px] w-full">
                <span className="text-[10px] text-[#EBEBF599] font-bold leading-tight">D{day.dayNum}</span>
                <span className="text-[9px] text-[rgba(235,235,245,0.4)] font-medium leading-tight">{formattedDate}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-[16px] mt-2">
        <div className="flex items-center gap-[6px]">
          <div className="w-[8px] h-[8px] rounded-full bg-[#D4FF00]"></div>
          <span className="text-[10px] text-[#EBEBF599] uppercase tracking-[0.05em] font-bold">{type === "calorie" ? "Under Target" : "In range"}</span>
        </div>
        <div className="flex items-center gap-[6px]">
          <div className="w-[8px] h-[8px] rounded-full bg-[#FF4D1C]"></div>
          <span className="text-[10px] text-[#EBEBF599] uppercase tracking-[0.05em] font-bold">{type === "calorie" ? "Over Target" : "Not in range"}</span>
        </div>
        <div className="flex items-center gap-[6px]">
          <div className="w-[8px] h-[8px] rounded-full bg-[#737373]"></div>
          <span className="text-[10px] text-[#EBEBF599] uppercase tracking-[0.05em] font-bold">In Calculation (Today)</span>
        </div>
      </div>
    </div>
  );
}

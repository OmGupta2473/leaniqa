import { Logo } from "@/shared/components/Logo";
import React from 'react';
import { PerfProfiler } from '@/shared/utils/perfDebug';
import { authService } from '@/features/auth/services/authService';
import { useCallback } from 'react';
import { useUserStore } from "@/features/profile/store/userStore";
import { useAppStore } from "@/app/store";
import { cn } from "@/shared/utils/utils";
import {
  LayoutDashboard,
  MessageSquare,
  FileBarChart,
  CreditCard,
  LogOut,
  User,
  Dumbbell,
  Activity,
} from "lucide-react";
import { supabase } from "@/shared/utils/supabase";
import { useQueryClient } from "@tanstack/react-query";
import { NavLink, useNavigate } from "react-router-dom";
import { useHasCompletedOnboarding } from '@/shared/hooks/useHasCompletedOnboarding';
import { motion, AnimatePresence } from 'motion/react';
import { preloadRoute } from '@/router/preload';

const navItems = [
  { id: "/dashboard", icon: LayoutDashboard, label: "Dashboard" },
  { id: "/meals", icon: MessageSquare, label: "Meals", dot: true },
  { id: "/gym", icon: Dumbbell, label: "Gym" },
  { id: "/workouts", icon: Activity, label: "Workouts" },
  { id: "/reports", icon: FileBarChart, label: "Reports" },
];

export function Sidebar({ className }: { className?: string }) {
  const navigate = useNavigate();

  const { hasCompletedOnboarding } = useHasCompletedOnboarding();

  return (
    <PerfProfiler id="Sidebar">
      <nav aria-label="Main Navigation"
      className={cn("flex flex-col h-full w-full overflow-hidden", className)}
      style={{
        background: 'var(--color-bg-raised)',
        borderRight: '0.5px solid rgba(255,255,255,0.06)'
      }}
    >
      <div
        className="flex items-center gap-3 cursor-pointer transition-opacity hover:opacity-80"
        onClick={() => navigate('/dashboard')}
        style={{
          padding: '20px',
          borderBottom: '0.5px solid rgba(255,255,255,0.06)'
        }}
      >
        <Logo className="w-8 h-8 drop-shadow-[0_8px_32px_rgba(0,0,0,0.15)]" />
        <span
          className="font-semibold"
          style={{
            fontSize: '18px',
            letterSpacing: '-0.4px',
            color: 'rgba(255,255,255,0.92)'
          }}
        >
          LeanIQA
        </span>
      </div>

      <div className="flex flex-col gap-1 p-2 flex-1">
        <div className="overline px-5 pt-3 pb-1">Menu</div>

        {navItems.map((item) => (
          <NavLink
            key={item.id}
            to={item.id}
            onMouseEnter={() => preloadRoute(item.id)}
            onFocus={() => preloadRoute(item.id)}
            onTouchStart={() => preloadRoute(item.id)}
            onClick={(e) => {
              if (!hasCompletedOnboarding) {
                e.preventDefault();
              }
            }}
            title={item.label}
            aria-label={item.label}
            className="group relative"
            style={{ textDecoration: 'none', display: 'flex' }}
          >
            {({ isActive }) => {
              const isItemDisabled = !hasCompletedOnboarding;
              return (
                <div
                  className={cn(
                    "flex items-center gap-3 w-full transition-all duration-150 ease-in-out cursor-pointer",
                    isItemDisabled && "cursor-not-allowed opacity-50"
                  )}
                  style={{
                    height: '40px',
                    padding: '0 12px',
                    borderRadius: '10px',
                    margin: '2px 8px',
                    background: isActive ? 'rgba(255,255,255,0.08)' : 'transparent',
                    borderLeft: isActive ? '2px solid #D4FF00' : '2px solid transparent',
                    color: isActive ? '#fff' : 'rgba(255,255,255,0.5)'
                  }}
                  onMouseEnter={(e) => {
                    if (!isActive && !isItemDisabled) {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'transparent';
                    }
                  }}
                >
                  <item.icon size={20} strokeWidth={2} className="shrink-0" />
                  <span className="text-[14px] font-medium tabular-nums">{item.label}</span>
                  {item.dot && (
                    <span
                      className="w-[6px] h-[6px] rounded-full absolute right-4"
                      style={{ background: '#D4FF00' }}
                    />
                  )}
                </div>
              );
            }}
          </NavLink>
        ))}

        <div className="flex-1" />
        <div className="overline px-5 pt-3 pb-1">Account</div>

        <NavLink
          to="/profile"
          onMouseEnter={() => preloadRoute('/profile')}
          onFocus={() => preloadRoute('/profile')}
          onTouchStart={() => preloadRoute('/profile')}
          onClick={(e) => {
            if (!hasCompletedOnboarding) {
              e.preventDefault();
            }
          }}
          title="Profile"
          aria-label="Profile"
          className="group relative"
          style={{ textDecoration: 'none', display: 'flex' }}
        >
          {({ isActive }) => {
              const isItemDisabled = !hasCompletedOnboarding;
              return (
                <div
                  className={cn(
                    "flex items-center gap-3 w-full transition-all duration-150 ease-in-out cursor-pointer",
                    isItemDisabled && "cursor-not-allowed opacity-50"
                  )}
                  style={{
                    height: '40px',
                    padding: '0 12px',
                    borderRadius: '10px',
                    margin: '2px 8px',
                    background: isActive ? 'rgba(255,255,255,0.08)' : 'transparent',
                    borderLeft: isActive ? '2px solid #D4FF00' : '2px solid transparent',
                    color: isActive ? '#fff' : 'rgba(255,255,255,0.5)'
                  }}
                  onMouseEnter={(e) => {
                    if (!isActive && !isItemDisabled) {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'transparent';
                    }
                  }}
                >
                  <User size={20} strokeWidth={2} className="shrink-0" />
                  <span className="text-[14px] font-medium">Profile</span>
                </div>
              );
          }}
        </NavLink>

        <NavLink
          to="/pricing"
          onClick={(e) => {
            if (!hasCompletedOnboarding) {
              e.preventDefault();
            }
          }}
          title="Plans"
          aria-label="Plans"
          className="group relative"
          style={{ textDecoration: 'none', display: 'flex' }}
        >
          {({ isActive }) => {
              const isItemDisabled = !hasCompletedOnboarding;
              return (
                <div
                  className={cn(
                    "flex items-center gap-3 w-full transition-all duration-150 ease-in-out cursor-pointer",
                    isItemDisabled && "cursor-not-allowed opacity-50"
                  )}
                  style={{
                    height: '40px',
                    padding: '0 12px',
                    borderRadius: '10px',
                    margin: '2px 8px',
                    background: isActive ? 'rgba(255,255,255,0.08)' : 'transparent',
                    borderLeft: isActive ? '2px solid #D4FF00' : '2px solid transparent',
                    color: isActive ? '#fff' : 'rgba(255,255,255,0.5)'
                  }}
                  onMouseEnter={(e) => {
                    if (!isActive && !isItemDisabled) {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'transparent';
                    }
                  }}
                >
                  <CreditCard size={20} strokeWidth={2} className="shrink-0" />
                  <span className="text-[14px] font-medium">Plans</span>
                </div>
              );
          }}
        </NavLink>

        <button
          onClick={() => authService.logout()}
          title="Logout"
          aria-label="Logout"
          className="group relative border-none bg-transparent"
          style={{ display: 'flex' }}
        >
          <div
            className="flex items-center gap-3 w-full transition-all duration-150 ease-in-out cursor-pointer"
            style={{
              height: '40px',
              padding: '0 12px',
              borderRadius: '10px',
              margin: '2px 8px',
              borderLeft: '2px solid transparent',
              color: 'rgba(255,255,255,0.5)'
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
              e.currentTarget.style.color = '#FF4D1C';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'rgba(255,255,255,0.5)';
            }}
          >
            <LogOut size={20} strokeWidth={2} className="shrink-0" />
            <span className="text-[14px] font-medium">Logout</span>
          </div>
        </button>
      </div>
    </nav>
    </PerfProfiler>
  );
}
import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  Trash2,
  X,
  Undo2,
  Wand2,
} from 'lucide-react';
import {
  useSnackbarStore,
  SnackbarItem,
  SnackbarVariant,
} from '../state/useSnackbarStore';
import { useUIStore } from '../state/useUIStore';
import { SPRING_TACTILE } from '../motion/appleSprings';

const VARIANT_ICONS: Record<SnackbarVariant, React.ReactNode> = {
  success: <CheckCircle2 size={16} strokeWidth={2.2} style={{ color: '#4ADE80', flexShrink: 0 }} />,
  info: <Sparkles size={16} strokeWidth={2.2} style={{ color: '#DBF2FC', flexShrink: 0 }} />,
  warning: <AlertTriangle size={16} strokeWidth={2.2} style={{ color: '#FBBF24', flexShrink: 0 }} />,
  destructive: <Trash2 size={16} strokeWidth={2.2} style={{ color: '#FD6E8E', flexShrink: 0 }} />,
};

const VARIANT_ACCENT_COLORS: Record<SnackbarVariant, string> = {
  success: '#4ADE80',
  info: '#DBF2FC',
  warning: '#FBBF24',
  destructive: '#FD6E8E',
};

interface SnackbarCapsuleProps {
  item: SnackbarItem;
  isPaused: boolean;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  onDismiss: () => void;
}

const SnackbarCapsule = React.forwardRef<HTMLDivElement, SnackbarCapsuleProps>(({
  item,
  isPaused,
  onHoverStart,
  onHoverEnd,
  onDismiss,
}, ref) => {
  const duration = item.durationMs ?? 2400;
  const [remainingMs, setRemainingMs] = useState<number>(duration);
  const lastTickRef = useRef<number>(Date.now());

  // Reset remaining time whenever count or lastUpdatedAt changes
  useEffect(() => {
    setRemainingMs(duration);
    lastTickRef.current = Date.now();
  }, [item.count, item.lastUpdatedAt, duration]);

  // Visual countdown progress bar
  useEffect(() => {
    if (isPaused) {
      lastTickRef.current = Date.now();
      return;
    }

    const interval = setInterval(() => {
      const now = Date.now();
      const delta = now - lastTickRef.current;
      lastTickRef.current = now;

      setRemainingMs((prev) => {
        const next = prev - delta;
        return next > 0 ? next : 0;
      });
    }, 40);

    return () => clearInterval(interval);
  }, [isPaused]);

  const progressPercent = Math.max(0, Math.min(100, (remainingMs / duration) * 100));
  const accentColor = VARIANT_ACCENT_COLORS[item.variant];

  const handleUndo = (e: React.MouseEvent) => {
    e.stopPropagation();
    // a. Langsung tutup snackbar tersebut
    onDismiss();

    // b. Panggil commandManager.undo() tepat 1 kali
    if (item.onUndo) {
      item.onUndo();
    } else {
      const engine = useUIStore.getState().engine;
      if (engine) {
        engine.undo();
      }
    }

    // c. Tampilkan snackbar singkat bertuliskan Aksi Dibatalkan tanpa tombol Urungkan
    useSnackbarStore.getState().showSnackbar({
      variant: 'info',
      title: 'Aksi Dibatalkan',
      undoable: false,
      groupKey: 'action_undone',
    });
  };

  const handleAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (item.action) {
      item.action.onClick();
    }
    onDismiss();
  };

  return (
    <motion.div
      ref={ref}
      layout
      initial={{ opacity: 0, y: -12, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.95 }}
      transition={SPRING_TACTILE}
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      style={{
        position: 'relative',
        width: 'fit-content',
        maxWidth: 'min(520px, calc(100vw - 32px))',
        padding: '8px 14px',
        borderRadius: '9999px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        background: 'rgba(7, 22, 46, 0.92)',
        backdropFilter: 'blur(18px) saturate(165%)',
        WebkitBackdropFilter: 'blur(18px) saturate(165%)',
        border: '1px solid rgba(211, 239, 250, 0.18)',
        boxShadow: '0 10px 28px rgba(3, 10, 24, 0.42)',
        userSelect: 'none',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        pointerEvents: 'auto',
      }}
    >
      {/* 1. Ikon SVG 16px */}
      {VARIANT_ICONS[item.variant]}

      {/* 2. Teks Judul Ringkas */}
      <span
        style={{
          fontFamily: 'var(--font-sans, "Plus Jakarta Sans", sans-serif)',
          fontSize: '12px',
          fontWeight: 700,
          color: '#DBF2FC',
          letterSpacing: '-0.01em',
          maxWidth: '260px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          flexShrink: 1,
        }}
        title={item.title}
      >
        {item.title}
      </span>

      {/* 3. Badge Counter (x2, x3...) jika count > 1 */}
      <AnimatePresence>
        {item.count > 1 && (
          <motion.span
            key={`badge-${item.count}`}
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.7, opacity: 0 }}
            transition={SPRING_TACTILE}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: '11px',
              fontWeight: 800,
              color: '#072D59',
              background: '#FD6E8E',
              boxShadow: 'none',
              padding: '1px 7px',
              borderRadius: '9999px',
              letterSpacing: '-0.02em',
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0,
            }}
          >
            x{item.count}
          </motion.span>
        )}
      </AnimatePresence>

      {/* 4. Chip Detail Singkat */}
      {item.detail && (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: '11px',
            fontWeight: 600,
            color: '#DBF2FC',
            background: 'rgba(219, 242, 252, 0.16)',
            border: '1px solid rgba(219, 242, 252, 0.25)',
            padding: '2px 7px',
            borderRadius: '9999px',
            whiteSpace: 'nowrap',
            letterSpacing: '0.01em',
            fontVariantNumeric: 'tabular-nums',
            flexShrink: 0,
          }}
        >
          {item.detail}
        </span>
      )}

      {/* Action Button (e.g. "Perbaiki Sekarang") */}
      {item.action && (
        <button
          onClick={handleAction}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            fontFamily: 'var(--font-sans, "Plus Jakarta Sans", sans-serif)',
            fontSize: '11px',
            fontWeight: 800,
            color: '#072D59',
            background: '#FD6E8E',
            padding: '3px 10px',
            borderRadius: '9999px',
            border: 'none',
            cursor: 'pointer',
            boxShadow: 'none',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'transform 0.1s ease',
          }}
          onMouseDown={(e) => (e.currentTarget.style.transform = 'scale(0.95)')}
          onMouseUp={(e) => (e.currentTarget.style.transform = 'scale(1)')}
        >
          <Wand2 size={12} strokeWidth={2.4} />
          <span>{item.action.label}</span>
        </button>
      )}

      {/* 5. Tombol Urungkan */}
      {item.undoable && (
        <button
          onClick={handleUndo}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            fontFamily: 'var(--font-sans, "Plus Jakarta Sans", sans-serif)',
            fontSize: '11px',
            fontWeight: 800,
            color: '#072D59',
            background: '#FD6E8E',
            padding: '3px 10px',
            borderRadius: '9999px',
            border: 'none',
            boxShadow: 'none',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'transform 0.1s ease',
          }}
          onMouseDown={(e) => (e.currentTarget.style.transform = 'scale(0.95)')}
          onMouseUp={(e) => (e.currentTarget.style.transform = 'scale(1)')}
        >
          <Undo2 size={12} strokeWidth={2.4} />
          <span>Urungkan</span>
        </button>
      )}

      {/* 6. Tombol Tutup X */}
      <button
        onClick={onDismiss}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '18px',
          height: '18px',
          borderRadius: '50%',
          background: 'transparent',
          border: 'none',
          color: '#DBF2FC',
          cursor: 'pointer',
          padding: 0,
          opacity: 0.85,
          flexShrink: 0,
          transition: 'opacity 0.1s ease',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
        onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.85')}
        title="Tutup Notifikasi"
      >
        <X size={12} strokeWidth={2.4} />
      </button>

      {/* Micro-Progress Bar (1.5px) */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: '14px',
          right: '14px',
          height: '1.5px',
          borderRadius: '1px',
          overflow: 'hidden',
          background: 'rgba(219, 242, 252, 0.2)',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${progressPercent}%`,
            background: '#FD6E8E',
            opacity: 0.9,
            transition: isPaused ? 'none' : 'width 40ms linear',
          }}
        />
      </div>
    </motion.div>
  );
});
SnackbarCapsule.displayName = 'SnackbarCapsule';

export const SnackbarHost: React.FC = () => {
  const items = useSnackbarStore((s) => s.items);
  const pausedItemIds = useSnackbarStore((s) => s.pausedItemIds);
  const dismissSnackbar = useSnackbarStore((s) => s.dismissSnackbar);
  const pauseTimer = useSnackbarStore((s) => s.pauseTimer);
  const resumeTimer = useSnackbarStore((s) => s.resumeTimer);

  return (
    <div
      style={{
        position: 'fixed',
        top: '76px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1100,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '8px',
        pointerEvents: 'none',
      }}
    >
      <AnimatePresence mode="popLayout">
        {items.map((item) => (
          <SnackbarCapsule
            key={item.id}
            item={item}
            isPaused={pausedItemIds.has(item.id)}
            onHoverStart={() => pauseTimer(item.id)}
            onHoverEnd={() => resumeTimer(item.id)}
            onDismiss={() => dismissSnackbar(item.id)}
          />
        ))}
      </AnimatePresence>
    </div>
  );
};

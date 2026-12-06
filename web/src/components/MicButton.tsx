import { useEffect } from 'react';
import { useVoice, voice } from '../ws/voice.js';

// ============================================================
// Кнопка микрофона: клик включает, повторный — выключает.
// ============================================================

export function MicButton({ hint }: { hint?: string }) {
  const myTalking = useVoice((s) => s.myTalking);
  const micError = useVoice((s) => s.micError);

  // Ушли из дня — микрофон гасим сами.
  useEffect(() => {
    return () => {
      if (useVoice.getState().myTalking) void voice.setTalking(false);
    };
  }, []);

  return (
    <div className="mic-row">
      <button
        type="button"
        className={myTalking ? 'mic-btn active' : 'mic-btn'}
        aria-pressed={myTalking}
        onClick={() => void voice.setTalking(!myTalking)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
        </svg>
        {myTalking ? 'Говорите…' : 'Микрофон'}
      </button>
      <span className="hint">
        {micError ?? hint ?? 'Нажмите, чтобы сказать городу; повторный клик — тишина.'}
      </span>
    </div>
  );
}

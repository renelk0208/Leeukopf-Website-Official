import { useState } from 'react';
import { useLocation } from 'react-router-dom';

// Floating "Ask our assistant" bubble: opens the Leeukopf Laboratories
// business agent in ChatGPT (new tab). Mirrors the GEL.IT.UP bubble on gelitup.com.
export const CHATGPT_AGENT_URL = 'https://chatgpt.com/b/leeukopf-com';
const DISMISS_KEY = 'leeukopf.assistantBubble.dismissed';

export default function AskAssistantBubble() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (!CHATGPT_AGENT_URL || dismissed) return null;
  if (pathname.startsWith('/admin') || pathname.startsWith('/portal') || pathname.startsWith('/b2b')) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="fixed bottom-36 right-4 z-[64] flex flex-col items-end gap-3 sm:bottom-40 sm:right-6">
      {open && (
        <div
          id="leeukopf-assistant-card"
          role="dialog"
          aria-label="Ask our assistant"
          className="w-72 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ring-1 ring-black/5 sm:w-80"
        >
          <div className="h-1 bg-[#1F2566]" />
          <div className="p-4">
            <div className="flex items-start gap-3">
              <img
                src="/img/Logos/watermark.logo.Lion.png"
                alt=""
                className="h-10 w-10 shrink-0 rounded-full bg-slate-50 object-contain p-1.5"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-black">Have a question?</p>
                <p className="mt-0.5 text-xs leading-relaxed text-black/60">
                  Ask our Leeukopf Laboratories assistant about private label, minimum orders, lead times and EU
                  compliance, 24/7.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="shrink-0 rounded-lg p-1 text-black/30 transition hover:bg-black/5 hover:text-black/60"
                aria-label="Close"
              >
                <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
                  <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
                </svg>
              </button>
            </div>
            <a
              href={CHATGPT_AGENT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 block rounded-xl bg-[#1F2566] py-2.5 text-center text-xs font-bold tracking-wide text-white transition hover:bg-[#2d3590]"
            >
              Start chat →
            </a>
            <div className="mt-2 flex items-center justify-between">
              <p className="text-[10px] text-black/40">Opens in ChatGPT in a new tab</p>
              <button
                type="button"
                onClick={dismiss}
                className="text-[10px] text-black/40 underline transition hover:text-black/70"
              >
                Hide
              </button>
            </div>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="leeukopf-assistant-card"
        aria-label={open ? 'Close assistant' : 'Ask our assistant'}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1F2566] shadow-xl ring-2 ring-white transition hover:bg-[#2d3590]"
      >
        {open ? (
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5 text-white" aria-hidden="true">
            <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6 text-white" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM2.25 12.76c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.184-4.183a1.14 1.14 0 0 1 .778-.332 48.294 48.294 0 0 0 5.83-.498c1.585-.233 2.708-1.626 2.708-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z"
            />
          </svg>
        )}
      </button>
    </div>
  );
}

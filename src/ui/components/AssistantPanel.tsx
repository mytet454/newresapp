/**
 * src/ui/components/AssistantPanel.tsx
 * Clinical Ledger AI Assistant Drawer for every merchant-side user.
 * - Understands Iraqi and Standard Arabic.
 * - Calls Gemini via src/ai/assistant.ts (read-only tool wrappers over services.*).
 * - Displays "الأرقام المستخدمة" under every answer, polite role refusals, and empty-period notices.
 * - Shows honest error banner if Gemini is not configured or fails; never fakes outputs.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { askAssistantWithGemini, isMerchantSideUser } from '../../ai/assistant';
import { AssistantChatMessage } from '../../domain/types';
import { useAuth } from '../context/AuthContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from './Button';
import { Drawer } from './Drawer';
import { StatusBadge } from './StatusBadge';

export interface AssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AssistantPanel: React.FC<AssistantPanelProps> = ({ isOpen, onClose }) => {
  const { user } = useAuth();
  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages.length]);

  if (!isMerchantSideUser(user) || !user) return null;

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || isSending) return;

    setErrorBanner(null);
    const userMsg: AssistantChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: question,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = messages
      .filter((m) => !m.error)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsSending(true);

    try {
      const result = await askAssistantWithGemini(user, question, nextHistory);
      const assistantMsg: AssistantChatMessage = {
        id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: result.answer,
        numbersUsed: result.numbersUsed,
        toolsCalled: result.toolsCalled,
        forbidden: result.forbidden || result.tenantViolation,
        noData: result.noData,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      const msg =
        err?.message ||
        'تعذر الحصول على رد من المساعد الذكي حالياً. تحقق من تهيئة خدمة Gemini أو الاتصال بالخادم.';
      setErrorBanner(msg);
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: msg,
          numbersUsed: [],
          error: true,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={AR_STRINGS.assistant.title}
      subtitle={`${AR_STRINGS.assistant.subtitle} (${AR_STRINGS.roles[user.role]})`}
      footer={
        <form onSubmit={handleSubmit} className="w-full flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={AR_STRINGS.assistant.inputPlaceholder}
            aria-label="سؤال المساعد الذكي"
            disabled={isSending}
            data-testid="assistant-question-input"
            className="flex-1 min-w-0 min-h-[44px] px-3.5 bg-[var(--color-surface)] border border-[var(--color-control-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] clinical-focus"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isSending}
            disabled={!input.trim() || isSending}
            data-testid="assistant-send-button"
            leftIcon={<Send className="w-4 h-4" strokeWidth={1.75} />}
          >
            {AR_STRINGS.assistant.sendButton}
          </Button>
        </form>
      }
    >
      <div className="space-y-4" data-testid="assistant-panel-body">
        {errorBanner && (
          <div
            role="alert"
            className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[14px] text-[var(--color-danger-ink)] flex items-start gap-2.5"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>{errorBanner}</span>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="space-y-4 py-2">
            <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2">
              <div className="flex items-center gap-2 text-[var(--color-primary-strong)] font-bold text-[15px]">
                <Bot className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span>{AR_STRINGS.assistant.emptyChatTitle}</span>
              </div>
              <p className="text-[14px] text-[var(--color-muted)] clinical-prose">
                {AR_STRINGS.assistant.emptyChatDesc}
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[14px] font-semibold text-[var(--color-muted)] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                <span>أمثلة أسئلة جاهزة</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {AR_STRINGS.assistant.prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={isSending}
                    onClick={() => void sendQuestion(prompt)}
                    className="min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface)] hover:bg-[var(--color-primary-soft)]/50 text-[14px] font-semibold text-[var(--color-ink)] text-right clinical-press clinical-focus cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((msg) =>
              msg.role === 'user' ? (
                <div
                  key={msg.id}
                  className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/30 text-[14px] font-semibold text-[var(--color-ink)]"
                >
                  {msg.text}
                </div>
              ) : (
                <div
                  key={msg.id}
                  className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface)] border border-[var(--color-line)] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--color-primary-strong)] flex items-center gap-1.5">
                      <Bot className="w-4 h-4" strokeWidth={1.75} />
                      <span>المساعد الذكي</span>
                    </span>
                    {msg.forbidden && (
                      <StatusBadge variant="warning" size="sm">
                        {AR_STRINGS.assistant.forbiddenBadge}
                      </StatusBadge>
                    )}
                    {!msg.forbidden && msg.noData && (
                      <StatusBadge variant="neutral" size="sm">
                        {AR_STRINGS.assistant.noDataBadge}
                      </StatusBadge>
                    )}
                    {msg.error && (
                      <StatusBadge variant="danger" size="sm">
                        تعذر التنفيذ
                      </StatusBadge>
                    )}
                  </div>

                  <p className="text-[14px] leading-relaxed text-[var(--color-ink)] whitespace-pre-wrap">
                    {msg.text}
                  </p>

                  {!msg.error && (
                    <div
                      data-testid="assistant-numbers-used"
                      className="pt-2.5 border-t border-[var(--color-line)] space-y-1.5"
                    >
                      <div className="text-[13px] font-semibold text-[var(--color-muted)] flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                        <span>{AR_STRINGS.assistant.numbersUsedTitle}</span>
                      </div>
                      {msg.numbersUsed && msg.numbersUsed.length > 0 ? (
                        <dl className="divide-y divide-[var(--color-line)] text-[13px]">
                          {msg.numbersUsed.map((num, idx) => (
                            <div
                              key={`${num.label}_${idx}`}
                              className="py-1.5 flex items-center justify-between gap-3"
                            >
                              <dt className="text-[var(--color-muted)] truncate">{num.label}</dt>
                              <dd className="num-tabular font-bold text-[var(--color-ink)] shrink-0">
                                {num.value}
                                {num.unit ? ` ${num.unit}` : ''}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="text-[13px] text-[var(--color-muted)]">
                          لا توجد أرقام مستخدمة لهذا الرد.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>
    </Drawer>
  );
};

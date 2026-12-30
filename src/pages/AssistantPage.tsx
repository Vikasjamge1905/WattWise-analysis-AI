import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { toast } from 'sonner';
import { Plus, Send, Copy, ThumbsUp, ThumbsDown, Trash2, Loader2 } from 'lucide-react';
import { chatService } from '@/src/services/intelligence';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card } from '@/src/components/ui/Primitives';

const SUGGESTED = [
  'Which branch consumes the most electricity?',
  'Predict my electricity bill for the next 3 months.',
  'Will I exceed my electricity budget?',
  'How much could I save by reducing consumption by 10%?',
  'Which bills contain quality check errors?',
  'Compare my electricity usage for the last 6 months.',
];

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  tool_calls?: Array<{ name: string; args: Record<string, unknown> }>;
  chart_spec?: {
    type: 'bar' | 'line';
    title: string;
    xKey: string;
    yKey: string;
    unit: string;
    data: Array<Record<string, string | number>>;
  } | null;
  feedback?: 'up' | 'down' | null;
}

export function AssistantPage() {
  const { businessId } = useAppStore();
  const qc = useQueryClient();

  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const { data: sessions = [] } = useQuery({
    queryKey: ['chat-sessions', businessId],
    queryFn: () => chatService.getSessions(businessId),
    enabled: Boolean(businessId),
  });

  const openSession = async (id: string) => {
    try {
      const res = await chatService.getSession(id);
      setActiveSessionId(id);
      setMessages(res.messages);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleNewChat = () => {
    setActiveSessionId(undefined);
    setMessages([]);
  };

  const sendMessage = async (text: string) => {
    const prompt = text.trim();
    if (!prompt || sending) return;
    setInput('');
    const tempUser: ChatMsg = { id: `tmp-${Date.now()}`, role: 'user', content: prompt };
    setMessages((prev) => [...prev, tempUser]);
    setSending(true);
    try {
      const res = await chatService.send({
        business_id: businessId,
        session_id: activeSessionId,
        message: prompt,
      });
      setActiveSessionId(res.session_id);
      setMessages((prev) => [
        ...prev,
        {
          id: res.message_id,
          role: 'assistant',
          content: res.reply,
          sources: res.sources,
          tool_calls: res.tool_calls,
          chart_spec: res.chart_spec,
        },
      ]);
      qc.invalidateQueries({ queryKey: ['chat-sessions', businessId] });
    } catch (err: any) {
      toast.error(err.message);
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `Unable to reach WattWise Copilot: ${err.message}`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleFeedback = async (msgId: string, fb: 'up' | 'down') => {
    try {
      await chatService.feedback(msgId, fb);
      setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, feedback: fb } : m)));
      toast.success('Feedback recorded.');
    } catch {
      // ignore
    }
  };

  const handleDeleteSession = async (id: string) => {
    await chatService.deleteSession(id);
    if (activeSessionId === id) handleNewChat();
    qc.invalidateQueries({ queryKey: ['chat-sessions', businessId] });
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-4 h-[calc(100vh-140px)] min-h-[560px]">
      {/* Session Sidebar */}
      <Card className="hidden lg:flex flex-col p-4 overflow-hidden">
        <Button size="sm" className="w-full mb-4" onClick={handleNewChat}>
          <Plus className="h-4 w-4" /> New Conversation
        </Button>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] mb-2">History</p>
        <div className="flex-1 overflow-y-auto space-y-1">
          {sessions.map((s: any) => (
            <div
              key={s.id}
              className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs cursor-pointer ${
                activeSessionId === s.id
                  ? 'bg-[#D1FAE5]/70 text-[#065F46] font-medium dark:bg-[#059669]/20 dark:text-[#10B981]'
                  : 'text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <button onClick={() => openSession(s.id)} className="truncate flex-1 text-left cursor-pointer">
                {s.title}
              </button>
              <button
                onClick={() => handleDeleteSession(s.id)}
                className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-500 cursor-pointer"
                title="Delete conversation"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {sessions.length === 0 && <p className="text-xs text-[#64748B] py-4">No conversations yet.</p>}
        </div>
      </Card>

      {/* Main Chat Panel */}
      <Card className="lg:col-span-3 flex flex-col p-0 overflow-hidden">
        <div className="border-b border-[#E2E8F0] px-5 py-3 flex items-center justify-between dark:border-[#1E293B]">
          <div>
            <h2 className="text-sm font-semibold">WattWise Copilot</h2>
            <p className="text-[11px] text-[#64748B]">
              Powered by Gemini with authorized read-only energy tools · All numbers computed by SQL & Python/TS services
            </p>
          </div>
          <Button variant="secondary" size="sm" className="lg:hidden" onClick={handleNewChat}>
            <Plus className="h-3.5 w-3.5" /> New
          </Button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto py-8 space-y-5 text-center">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Ask anything about your electricity usage</h3>
                <p className="text-sm text-[#64748B] mt-1">
                  WattWise Copilot calls verified backend tools for bills, branches, forecasts, budgets, anomalies, and savings simulations.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-left">
                {SUGGESTED.map((q) => (
                  <button
                    key={q}
                    onClick={() => sendMessage(q)}
                    className="rounded-xl border border-[#E2E8F0] p-3 text-xs font-medium text-[#0F172A] hover:border-[#059669] hover:bg-[#ECFDF5]/60 transition-colors cursor-pointer dark:border-[#1E293B] dark:text-slate-200 dark:hover:bg-[#059669]/10"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                    m.role === 'user'
                      ? 'bg-[#065F46] text-white'
                      : 'bg-slate-50 border border-[#E2E8F0] text-[#0F172A] dark:bg-[#0F172A] dark:border-[#1E293B] dark:text-slate-100'
                  }`}
                >
                  {m.role === 'assistant' ? (
                    <div className="space-y-3">
                      <div className="prose prose-sm dark:prose-invert max-w-none prose-table:text-xs">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                      </div>

                      {m.chart_spec && m.chart_spec.data?.length > 0 && (
                        <div className="rounded-xl border border-[#E2E8F0] bg-white p-3 dark:border-[#1E293B] dark:bg-[#111827]">
                          <p className="text-xs font-semibold mb-2">{m.chart_spec.title}</p>
                          <div className="h-44">
                            <ResponsiveContainer width="100%" height="100%">
                              {m.chart_spec.type === 'bar' ? (
                                <BarChart data={m.chart_spec.data}>
                                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.5} />
                                  <XAxis dataKey={m.chart_spec.xKey} tick={{ fontSize: 10, fill: '#64748B' }} />
                                  <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                                  <Tooltip />
                                  <Bar dataKey={m.chart_spec.yKey} fill="#059669" radius={[4, 4, 0, 0]} />
                                </BarChart>
                              ) : (
                                <LineChart data={m.chart_spec.data}>
                                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.5} />
                                  <XAxis dataKey={m.chart_spec.xKey} tick={{ fontSize: 10, fill: '#64748B' }} />
                                  <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                                  <Tooltip />
                                  <Line type="monotone" dataKey={m.chart_spec.yKey} stroke="#059669" strokeWidth={2} />
                                </LineChart>
                              )}
                            </ResponsiveContainer>
                          </div>
                        </div>
                      )}

                      {m.sources && m.sources.length > 0 && (
                        <p className="text-[11px] text-[#64748B] border-t border-[#E2E8F0] pt-2 dark:border-[#1E293B]">
                          Sources: {m.sources.slice(0, 4).join(' · ')}
                        </p>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          onClick={() => { navigator.clipboard.writeText(m.content); toast.success('Copied response'); }}
                          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          title="Copy"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleFeedback(m.id, 'up')}
                          className={`cursor-pointer ${m.feedback === 'up' ? 'text-[#059669]' : 'text-slate-400 hover:text-[#059669]'}`}
                          title="Helpful"
                        >
                          <ThumbsUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleFeedback(m.id, 'down')}
                          className={`cursor-pointer ${m.feedback === 'down' ? 'text-[#EF4444]' : 'text-slate-400 hover:text-[#EF4444]'}`}
                          title="Not helpful"
                        >
                          <ThumbsDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <span>{m.content}</span>
                  )}
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#059669]" /> Querying authorized energy tools...
            </div>
          )}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="border-t border-[#E2E8F0] p-4 flex items-center gap-2 dark:border-[#1E293B]"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about bills, budgets, anomalies, forecasts, or savings..."
            disabled={sending}
            className="flex-1 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm focus:border-[#059669] focus:outline-none dark:border-[#1E293B] dark:bg-[#0B1117]"
          />
          <Button type="submit" disabled={sending || !input.trim()}>
            <Send className="h-4 w-4" /> Send
          </Button>
        </form>
      </Card>
    </div>
  );
}

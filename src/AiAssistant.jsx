import { useEffect, useRef, useState } from 'react';

/* ──────────── provider presets ────────────
 * OpenAI-compatible providers (deepseek / openai / kimi / custom) share the
 * /chat/completions shape; anthropic uses its own /v1/messages shape.        */
const PROVIDERS = {
  deepseek:  { label: 'DeepSeek',      baseUrl: 'https://api.deepseek.com',   model: 'deepseek-v4-pro',               kind: 'openai',    keyHint: 'sk-…(DeepSeek 平台 API Key)' },
  openai:    { label: 'OpenAI (GPT)',  baseUrl: 'https://api.openai.com/v1',   model: 'gpt-4o-mini',                   kind: 'openai',    keyHint: 'sk-…(OpenAI API Key)' },
  anthropic: { label: 'Claude',        baseUrl: 'https://api.anthropic.com',   model: 'claude-sonnet-4-6',             kind: 'anthropic', keyHint: 'sk-ant-…(Anthropic API Key)' },
  kimi:      { label: 'Kimi / 月之暗面', baseUrl: 'https://api.moonshot.cn/v1',  model: 'moonshot-v1-8k',                kind: 'openai',    keyHint: 'sk-…(Moonshot API Key)' },
  custom:    { label: '自定义 (OpenAI 兼容)', baseUrl: '',                       model: '',                              kind: 'openai',    keyHint: 'API Key' },
};
const AI_STORAGE_KEY = 'kotodama_ai_v1';

/* ──────────── SSE line reader ──────────── */
async function* sseLines(resp) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) yield line;
    }
  }
  if (buf.trim()) yield buf.trim();
}

function endpointAndHeaders(cfg) {
  if (cfg.kind === 'anthropic') {
    return {
      url: (cfg.baseUrl || 'https://api.anthropic.com').replace(/\/$/, '') + '/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    };
  }
  return {
    url: (cfg.baseUrl || '').replace(/\/$/, '') + '/chat/completions',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.apiKey },
  };
}

/** Stream a chat completion, calling onToken(text) and onReasoning(text) per chunk. Returns {full, reasoning}. */
async function streamChat({ cfg, system, messages, onToken, onReasoning, thinkMode, thinkEffort, signal }) {
  const { url, headers } = endpointAndHeaders(cfg);
  let body;
  if (cfg.kind === 'anthropic') {
    body = { model: cfg.model, max_tokens: 3600, system, messages, stream: true };
    if (thinkMode) body.thinking = { type: 'enabled', budget_tokens: thinkEffort === 'max' ? 2048 : 1024 };
  } else {
    body = { model: cfg.model, messages: [{ role: 'system', content: system }, ...messages], stream: true, max_tokens: 3600 };
    if (thinkMode) {
      body.reasoning_effort = thinkEffort || 'high';
      body.extra_body = { thinking: { type: 'enabled' } };
    }
  }

  const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!resp.ok || !resp.body) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`${resp.status} ${resp.statusText} ${txt.slice(0, 240)}`);
  }
  let full = '', reasoning = '';
  for await (const line of sseLines(resp)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') break;
    let json; try { json = JSON.parse(data); } catch { continue; }
    if (json.type === 'message_stop') break;
    // reasoning content (DeepSeek / OpenAI o-series)
    const rTok = json.choices?.[0]?.delta?.reasoning_content ?? '';
    if (rTok) { reasoning += rTok; if (onReasoning) onReasoning(rTok); }
    // normal content
    const tok =
      json.choices?.[0]?.delta?.content ??
      (json.type === 'content_block_delta' ? json.delta?.text : '') ?? '';
    if (tok) { full += tok; onToken(tok); }
  }
  return { full, reasoning };
}

/** Non-streaming fallback (some endpoints/CORS setups block streaming). */
async function chatOnce({ cfg, system, messages, thinkMode, thinkEffort, signal }) {
  const { url, headers } = endpointAndHeaders(cfg);
  let body;
  if (cfg.kind === 'anthropic') {
    body = { model: cfg.model, max_tokens: 3600, system, messages };
    if (thinkMode) body.thinking = { type: 'enabled', budget_tokens: thinkEffort === 'max' ? 2048 : 1024 };
  } else {
    body = { model: cfg.model, messages: [{ role: 'system', content: system }, ...messages], max_tokens: 3600 };
    if (thinkMode) {
      body.reasoning_effort = thinkEffort || 'high';
      body.extra_body = { thinking: { type: 'enabled' } };
    }
  }
  const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!resp.ok) { const txt = await resp.text().catch(() => ''); throw new Error(`${resp.status} ${resp.statusText} ${txt.slice(0, 240)}`); }
  const json = await resp.json();
  if (cfg.kind === 'anthropic') {
    const reasoning = json.content?.filter(c => c.type === 'thinking')?.map(c => c.thinking).join('') ?? '';
    const text = json.content?.filter(c => c.type === 'text')?.map(c => c.text).join('') ?? '';
    return { full: text, reasoning };
  }
  const reasoning = json.choices?.[0]?.message?.reasoning_content ?? '';
  const text = json.choices?.[0]?.message?.content ?? '';
  return { full: text, reasoning };
}

/** Best-effort web search via Jina (proxied through Vite, CORS-free). */
async function webSearch(query, signal) {
  try {
    // Vite dev proxy: /api/search?q=... → https://s.jina.ai/?q=...
    const r = await fetch(`/api/search/?q=${encodeURIComponent(query)}`,
      { headers: { Accept: 'text/plain' }, signal });
    if (!r.ok) return { ok: false, text: '' };
    const t = await r.text();
    return { ok: true, text: t.slice(0, 3500) };
  } catch { return { ok: false, text: '' }; }
}

/* ──────────── tiny markdown → html (escaped) ──────────── */
function mdToHtml(src) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const lines = src.split('\n');
  let out = '', inUl = false, inCode = false, code = '';
  for (const ln of lines) {
    if (ln.trim().startsWith('```')) {
      if (inCode) { out += '<pre><code>' + esc(code) + '</code></pre>'; code = ''; inCode = false; }
      else inCode = true;
      continue;
    }
    if (inCode) { code += ln + '\n'; continue; }
    const b = ln.match(/^\s*[-*]\s+(.+)/);
    const num = ln.match(/^\s*(\d+)\.\s+(.+)/);
    const h = ln.match(/^#{1,6}\s*(.+)/);
    if (b) { if (!inUl) { out += '<ul>'; inUl = true; } out += '<li>' + inline(b[1]) + '</li>'; continue; }
    if (inUl) { out += '</ul>'; inUl = false; }
    if (num) { out += '<div class="ai-num"><b>' + num[1] + '.</b> ' + inline(num[2]) + '</div>'; continue; }
    if (h) { out += '<div class="ai-h">' + inline(h[1]) + '</div>'; continue; }
    if (ln.trim() === '') { out += '<div class="ai-sp"></div>'; continue; }
    out += '<p>' + inline(ln) + '</p>';
  }
  if (inUl) out += '</ul>';
  if (inCode) out += '<pre><code>' + esc(code) + '</code></pre>';
  return out;
}

/* ──────────── component ──────────── */
export default function AiAssistant({ open, onClose, contextTerms = [], subjectLabel = '全部', pinnedTerm = null, accent = '#8ea2c8' }) {
  const [cfg, setCfg] = useState(() => {
    const base = { provider: 'deepseek', ...PROVIDERS.deepseek, apiKey: '' };
    try {
      const raw = localStorage.getItem(AI_STORAGE_KEY);
      if (raw) return { ...base, ...JSON.parse(raw) };
    } catch {}
    return base;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [messages, setMessages] = useState([]); // { role:'user'|'assistant', content, reasoning? }
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [web, setWeb] = useState(false);
  const [thinkMode, setThinkMode] = useState(false);
  const [thinkEffort, setThinkEffort] = useState('high'); // 'high' | 'max'
  const [error, setError] = useState('');
  const abortRef = useRef(null);
  const scrollRef = useRef(null);

  // persist config (key included — personal-use local tool)
  useEffect(() => {
    try { localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(cfg)); } catch {}
  }, [cfg]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, busy]);

  // open settings automatically if no key yet
  useEffect(() => { if (open && !cfg.apiKey) setSettingsOpen(true); }, [open]); // eslint-disable-line

  const pickProvider = (p) => {
    const preset = PROVIDERS[p];
    setCfg(c => ({
      ...c, provider: p, kind: preset.kind,
      // keep custom edits, otherwise apply preset defaults
      baseUrl: p === 'custom' ? c.baseUrl : preset.baseUrl,
      model: p === 'custom' ? c.model : preset.model,
    }));
  };

  function buildSystem() {
    let sys = '你是「言灵助手」,专门帮助中国留学生适应和学习美国全英文(English-medium)课程。' +
      '请用简体中文回答,英文专业术语保留英文并在首次出现时给出中文。' +
      '回答条理清晰、重点突出、语气鼓励;涉及学术概念时给出准确定义和易懂的类比。';
    if (contextTerms.length) {
      const list = contextTerms.slice(0, 40)
        .map(t => `- ${t.term}${t.zh ? '(' + t.zh + ')' : ''}: ${t.definition || ''}`.trim())
        .join('\n');
      sys += `\n\n【当前学习集:「${subjectLabel}」共 ${contextTerms.length} 个术语,以下为参考(最多列出40个)】\n${list}`;
    }
    if (pinnedTerm) {
      sys += `\n\n【用户当前选中的术语】${pinnedTerm.term}${pinnedTerm.zh ? '(' + pinnedTerm.zh + ')' : ''} — ${pinnedTerm.definition || ''}`;
    }
    return sys;
  }

  async function run(userText) {
    if (busy) return;
    if (!cfg.apiKey) { setError('请先在设置中填写 API Key。'); setSettingsOpen(true); return; }
    if (!cfg.baseUrl || !cfg.model) { setError('请在设置中填写接口地址与模型名。'); setSettingsOpen(true); return; }
    setError('');
    const history = [...messages, { role: 'user', content: userText }];
    setMessages([...history, { role: 'assistant', content: '', reasoning: '' }]);
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      let sys = buildSystem();
      if (web) {
        const res = await webSearch(userText, ctrl.signal);
        if (res.ok && res.text) {
          sys += `\n\n【联网搜索结果(供参考,可能不完整,请甄别)】\n${res.text}`;
        } else {
          setError('联网搜索暂不可用(可能被限流或需要密钥),已用模型自身知识回答。');
        }
      }
      const apiMessages = history.map(m => ({ role: m.role, content: m.content }));
      const setLast = (txt, reason) => setMessages(prev => {
        const next = prev.slice();
        next[next.length - 1] = { role: 'assistant', content: txt, reasoning: reason ?? next[next.length - 1]?.reasoning ?? '' };
        return next;
      });
      let acc = '', reasoningAcc = '';
      try {
        const result = await streamChat({
          cfg, system: sys, messages: apiMessages,
          thinkMode, thinkEffort, signal: ctrl.signal,
          onToken: (t) => { acc += t; setLast(acc, reasoningAcc); },
          onReasoning: (r) => { reasoningAcc += r; setLast(acc, reasoningAcc); },
        });
        if (result) {
          if (!acc && !result.full) {
            // fallback to non-streaming
            const once = await chatOnce({ cfg, system: sys, messages: apiMessages, thinkMode, thinkEffort, signal: ctrl.signal });
            setLast(once.full || '(无内容返回)', once.reasoning || '');
          } else if (!acc && result.full) {
            setLast(result.full, result.reasoning);
          }
        }
      } catch (streamErr) {
        if (ctrl.signal.aborted) throw streamErr;
        const once = await chatOnce({ cfg, system: sys, messages: apiMessages, thinkMode, thinkEffort, signal: ctrl.signal });
        setLast(once.full || '(无内容返回)', once.reasoning || '');
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setMessages(prev => {
          const next = prev.slice();
          next[next.length - 1] = { role: 'assistant', content: `⚠️ 请求失败:${e.message}\n\n请检查:接口地址 / 模型名 / API Key 是否正确,以及该接口是否允许浏览器直接调用(CORS)。`, reasoning: '' };
          return next;
        });
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  const stop = () => { abortRef.current?.abort(); setBusy(false); };
  const submit = () => { const t = input.trim(); if (!t) return; setInput(''); run(t); };

  const quick = {
    summarize: () => {
      if (!contextTerms.length) { setError('当前没有词汇可总结,先上传角色并添加词汇。'); return; }
      run(`请把「${subjectLabel}」的这些术语整理成一份中文学习清单:按主题或难度分组,每个术语给一句话记忆要点,并在结尾用 3 句话总结它们之间的联系。`);
    },
    explain: () => {
      if (!pinnedTerm) { setError('请先在星海里点选一个术语,再点「讲解所选术语」。'); return; }
      run(`请深入讲解术语 "${pinnedTerm.term}"${pinnedTerm.zh ? '(' + pinnedTerm.zh + ')' : ''}:1) 准确定义;2) 构词/词源帮助记忆;3) 两个英文例句并附中文翻译;4) 课堂或考试中的常见考点;5) 易混淆的词。`);
    },
    quiz: () => {
      if (!contextTerms.length) { setError('当前没有词汇可出题,先添加一些词汇。'); return; }
      run(`根据「${subjectLabel}」的术语出一套小测:3 道选择题 + 2 道填空题,题目用英文情境、选项用英文,最后单独给出答案和中文解析。`);
    },
    tips: () => run('我是正在美国上全英文课程的中国留学生,请给我一份实用的学习与课堂适应建议(听课、记笔记、读文献、参与讨论、记专业词汇),分点列出。'),
  };

  if (!open) return null;
  const provKeyHint = PROVIDERS[cfg.provider]?.keyHint || 'API Key';

  return (
    <div className="ai-panel" role="dialog" aria-label="AI 助手">
      <div className="ai-head">
        <span className="ai-title" style={{ color: accent }}>✦ 言灵助手</span>
        <div className="ai-head-btns">
          <button className="ai-icon" title="新聊天" onClick={() => { setMessages([]); setError(''); }} disabled={busy}>＋</button>
          <button className="ai-icon" title="设置" onClick={() => setSettingsOpen(s => !s)}>⚙</button>
          <button className="ai-icon" title="关闭" onClick={onClose}>×</button>
        </div>
      </div>

      {settingsOpen && (
        <div className="ai-settings">
          <label className="ai-field">
            <span>服务商</span>
            <select value={cfg.provider} onChange={e => pickProvider(e.target.value)}>
              {Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
          <label className="ai-field">
            <span>API Key</span>
            <input type="password" value={cfg.apiKey} placeholder={provKeyHint}
              onChange={e => setCfg(c => ({ ...c, apiKey: e.target.value }))} />
          </label>
          <label className="ai-field">
            <span>接口地址 (Base URL)</span>
            <input type="text" value={cfg.baseUrl} placeholder="https://api.deepseek.com/v1"
              onChange={e => setCfg(c => ({ ...c, baseUrl: e.target.value }))} />
          </label>
          <label className="ai-field">
            <span>模型</span>
            <input type="text" value={cfg.model} placeholder="deepseek-chat"
              onChange={e => setCfg(c => ({ ...c, model: e.target.value }))} />
          </label>
          <p className="ai-note">Key 仅保存在本机浏览器,用于直接调用所选服务商接口。若提示 CORS/网络错误,说明该接口不允许浏览器直连。</p>
        </div>
      )}

      <div className="ai-msgs" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="ai-empty">
            <p className="ai-empty-t">像 Notion AI 一样帮你学习全英文课程。</p>
            <p className="ai-empty-s">选一个快捷操作,或直接在下方提问。</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`ai-msg ai-${m.role}`}>
            {m.role === 'assistant'
              ? <div className="ai-bubble">
                  {m.reasoning && <details className="ai-reasoning"><summary>🧠 思考过程{m.reasoning.length > 80 ? ` (${m.reasoning.length} 字符)` : ''}</summary><pre>{m.reasoning}</pre></details>}
                  <div dangerouslySetInnerHTML={{ __html: mdToHtml(m.content || (busy && i === messages.length - 1 ? '思考中…' : '')) }} />
                </div>
              : <div className="ai-bubble">{m.content}</div>}
          </div>
        ))}
      </div>

      {error && <div className="ai-error">{error}</div>}

      <div className="ai-quick">
        <button onClick={quick.explain} disabled={busy}>讲解所选术语</button>
        <button onClick={quick.summarize} disabled={busy}>总结词汇</button>
        <button onClick={quick.quiz} disabled={busy}>生成小测</button>
        <button onClick={quick.tips} disabled={busy}>学习建议</button>
      </div>

      <div className="ai-composer">
        <label className={`ai-web ${web ? 'on' : ''}`} title="联网搜索 — 通过 Jina AI 获取实时信息注入上下文">
          <input type="checkbox" checked={web} onChange={e => setWeb(e.target.checked)} />
          <span>联网</span>
        </label>
        <label className={`ai-web ${thinkMode ? 'on' : ''}`} title={`思考模式 — DeepSeek/Claude 深度推理 ${thinkEffort === 'max' ? '(max 强度)' : '(high 强度)'}`}
          onClick={() => { if (!thinkMode) setThinkMode(true); else if (thinkEffort === 'high') setThinkEffort('max'); else { setThinkMode(false); setThinkEffort('high'); } }}>
          <span>{thinkMode ? (thinkEffort === 'max' ? '🧠 max' : '🧠 high') : '💭 思考'}</span>
        </label>
        <textarea
          rows={1} value={input} placeholder="问点什么…(Enter 发送 / Shift+Enter 换行)"
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
        />
        {busy
          ? <button className="ai-send stop" onClick={stop}>停止</button>
          : <button className="ai-send" onClick={submit} style={{ background: accent }}>发送</button>}
      </div>

      <style>{`
        .ai-panel { position: fixed; top: 0; right: 0; z-index: 70; width: 380px; max-width: 92vw; height: 100vh;
          display: flex; flex-direction: column; background: rgba(11,16,30,0.94); backdrop-filter: blur(20px) saturate(140%);
          border-left: 1px solid rgba(255,255,255,0.1); box-shadow: -18px 0 60px rgba(0,0,0,0.5);
          font-family: "Fraunces","Noto Serif SC",serif; color: #d0d8e8; animation: aiSlide 240ms cubic-bezier(.22,1,.36,1); }
        @keyframes aiSlide { from { transform: translateX(30px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        .ai-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px;
          border-bottom: 1px solid rgba(255,255,255,0.07); }
        .ai-title { font-size: 0.98rem; font-weight: 600; letter-spacing: 0.04em; }
        .ai-head-btns { display: flex; gap: 6px; }
        .ai-icon { width: 28px; height: 28px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1);
          background: rgba(255,255,255,0.04); color: #9fb0c6; cursor: pointer; font-size: 1rem; line-height: 1; }
        .ai-icon:hover { background: rgba(255,255,255,0.1); color: #e0e8f4; }

        .ai-settings { padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,0.07); background: rgba(255,255,255,0.02); }
        .ai-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
        .ai-field > span { font-size: 0.62rem; text-transform: uppercase; letter-spacing: 0.08em; color: #6b7d92; }
        .ai-field input, .ai-field select { font-family: inherit; font-size: 0.82rem; padding: 7px 10px; border-radius: 8px;
          border: 1.5px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: #e2e9f4; outline: none; }
        .ai-field input:focus, .ai-field select:focus { border-color: rgba(140,162,200,0.6); }
        .ai-field select option { background: #0e1424; }
        .ai-note { font-size: 0.68rem; color: #6b7d92; line-height: 1.5; margin-top: 2px; }

        .ai-msgs { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
        .ai-msgs::-webkit-scrollbar { width: 5px; }
        .ai-msgs::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 3px; }
        .ai-empty { text-align: center; margin: auto 0; color: #6b7d92; }
        .ai-empty-t { font-size: 0.92rem; color: #aebfd0; margin-bottom: 6px; }
        .ai-empty-s { font-size: 0.78rem; }
        .ai-msg { display: flex; }
        .ai-user { justify-content: flex-end; }
        .ai-assistant { justify-content: flex-start; }
        .ai-bubble { max-width: 88%; font-size: 0.84rem; line-height: 1.62; padding: 10px 13px; border-radius: 13px;
          word-break: break-word; white-space: normal; }
        .ai-user .ai-bubble { background: rgba(140,162,200,0.2); border: 1px solid rgba(140,162,200,0.35); color: #eaf1ff;
          border-bottom-right-radius: 4px; white-space: pre-wrap; }
        .ai-assistant .ai-bubble { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
          color: #c8d4e4; border-bottom-left-radius: 4px; }
        .ai-bubble p { margin: 0 0 2px; }
        .ai-bubble .ai-h { font-weight: 600; color: #eaf1ff; margin: 8px 0 4px; font-size: 0.9rem; }
        .ai-bubble .ai-num { margin: 3px 0; }
        .ai-bubble .ai-sp { height: 6px; }
        .ai-bubble ul { margin: 4px 0; padding-left: 18px; }
        .ai-bubble li { margin: 2px 0; }
        .ai-bubble code { background: rgba(255,255,255,0.08); padding: 1px 5px; border-radius: 4px; font-size: 0.8em; }
        .ai-bubble pre { background: rgba(0,0,0,0.35); padding: 8px 10px; border-radius: 8px; overflow-x: auto; margin: 6px 0; }
        .ai-bubble pre code { background: none; padding: 0; }
        .ai-bubble strong { color: #eaf1ff; }
        .ai-reasoning { margin-bottom: 8px; border: 1px solid rgba(140,170,220,0.2); border-radius: 8px;
          background: rgba(140,170,220,0.04); overflow: hidden; }
        .ai-reasoning summary { font-size: 0.72rem; color: #9eb8e0; cursor: pointer; padding: 6px 10px;
          user-select: none; letter-spacing: 0.03em; }
        .ai-reasoning summary:hover { color: #bcd0f0; background: rgba(140,170,220,0.06); }
        .ai-reasoning pre { margin: 0; padding: 6px 10px 10px; font-size: 0.73rem; line-height: 1.55; color: #8ea4be;
          white-space: pre-wrap; word-break: break-word; background: none; }

        .ai-error { margin: 0 16px; padding: 8px 11px; font-size: 0.74rem; color: #ffc9a0; line-height: 1.5;
          background: rgba(255,160,90,0.08); border: 1px solid rgba(255,160,90,0.25); border-radius: 9px; }

        .ai-quick { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 16px 4px; }
        .ai-quick button { font-family: inherit; font-size: 0.72rem; padding: 5px 11px; border-radius: 14px;
          border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.04); color: #9fb0c6; cursor: pointer;
          transition: all 150ms; }
        .ai-quick button:hover:not(:disabled) { background: rgba(255,255,255,0.1); color: #e0e8f4; }
        .ai-quick button:disabled { opacity: 0.4; cursor: not-allowed; }

        .ai-composer { display: flex; align-items: flex-end; gap: 8px; padding: 10px 16px 16px; }
        .ai-web { display: flex; align-items: center; gap: 4px; font-size: 0.68rem; color: #6b7d92; cursor: pointer;
          padding: 6px 8px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); user-select: none; white-space: nowrap; }
        .ai-web.on { color: #9ec5ff; border-color: rgba(140,180,255,0.5); background: rgba(140,180,255,0.08); }
        .ai-web input { accent-color: #8ea2c8; }
        .ai-composer textarea { flex: 1; font-family: inherit; font-size: 0.84rem; padding: 9px 12px; border-radius: 11px;
          border: 1.5px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: #e2e9f4; outline: none;
          resize: none; max-height: 120px; line-height: 1.5; }
        .ai-composer textarea:focus { border-color: rgba(140,162,200,0.6); }
        .ai-send { font-family: inherit; font-size: 0.8rem; font-weight: 600; padding: 9px 16px; border-radius: 11px;
          border: none; color: #0a0f1c; cursor: pointer; white-space: nowrap; }
        .ai-send:hover { filter: brightness(1.1); }
        .ai-send.stop { background: rgba(255,120,120,0.2); border: 1px solid rgba(255,120,120,0.5); color: #ffb3b3; }

        @media (max-width: 640px) { .ai-panel { width: 100vw; } }
      `}</style>
    </div>
  );
}

// 大脑：小肥鱼人设（fish-soul 角色卡）+ OpenAI 兼容 LLM 生成弹幕回复
// key 解析优先级：config.brain.apiKey > 环境变量 SILICONFLOW_API_KEY > .credentials.yaml 里的 DeepSeek 平台 token
import fs from 'node:fs';

const DEFAULTS = {
  siliconflow: { baseURL: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4.1-Flash' },
  deepseek: { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
};

export function loadPersona(personaPath) {
  const raw = JSON.parse(fs.readFileSync(personaPath, 'utf8'));
  const d = raw?.data ?? {};
  const desc = String(d.description ?? '');
  const personality = String(d.personality ?? '');
  const name = String(d.name ?? '小肥鱼');
  return { name, desc, personality };
}

/** 从 .credentials.yaml 的 refs 段拿命名凭据（如 SILICONFLOW_API_KEY），只在本进程内存中使用，不打印 */
export function readCredentialRef(credentialsPath, name) {
  let txt;
  try {
    txt = fs.readFileSync(credentialsPath, 'utf8');
  } catch {
    return '';
  }
  const lines = txt.split(/\r?\n/);
  let inRefs = false;
  for (const line of lines) {
    if (/^refs:\s*$/.test(line)) {
      inRefs = true;
      continue;
    }
    if (!inRefs) continue;
    const m = line.match(new RegExp(`^\\s{2}${name}:\\s*(.+?)\\s*$`));
    if (m) return m[1].replace(/^["']|["']$/g, '');
  }
  return '';
}

/** 从 .credentials.yaml 里拿 DeepSeek 平台 token（只在本进程内存中使用，不打印） */
export function readDeepseekToken(credentialsPath) {
  let txt;
  try {
    txt = fs.readFileSync(credentialsPath, 'utf8');
  } catch {
    return '';
  }
  const lines = txt.split(/\r?\n/);
  let inBlock = false;
  for (const line of lines) {
    if (/^\s{2}deepseek-account-platform\/default:\s*$/.test(line)) {
      inBlock = true;
      continue;
    }
    if (inBlock) {
      // 离开该记录块（回到同级 key）
      if (/^\s{2}\S/.test(line) && !/^\s{4}/.test(line)) return '';
      const m = line.match(/^\s+token:\s*(.+?)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

export function resolveBrainConfig(cfg) {
  const b = cfg.brain ?? {};
  let provider = b.provider === 'siliconflow' || b.provider === 'deepseek' ? b.provider : 'auto';
  let apiKey =
    b.apiKey ||
    process.env.SILICONFLOW_API_KEY ||
    readCredentialRef(cfg.credentialsPath, 'SILICONFLOW_API_KEY') ||
    '';
  if (apiKey && provider === 'auto') provider = 'siliconflow';
  if (!apiKey) {
    const token = readDeepseekToken(cfg.credentialsPath);
    if (token) {
      apiKey = token;
      if (provider === 'auto') provider = 'deepseek';
    }
  }
  if (!apiKey) {
    throw new Error('没有可用的 LLM key：请检查 .dsh/.credentials.yaml 里的 SILICONFLOW_API_KEY，或在 config.json 的 brain.apiKey 里填 key');
  }
  const def = DEFAULTS[provider] ?? DEFAULTS.deepseek;
  return {
    provider,
    baseURL: b.baseURL || def.baseURL,
    model: b.model || def.model,
    apiKey,
    maxReplyChars: b.maxReplyChars ?? 20,
    contextDanmaku: b.contextDanmaku ?? 12,
    temperature: b.temperature ?? 0.9,
  };
}

function buildSystemPrompt(persona, cfg) {
  const lines = [];
  lines.push('你是「' + persona.name + '」，下面是你的人设卡，请完全按这个人设说话：');
  lines.push(persona.desc.slice(0, 12000));
  if (persona.personality) lines.push('【性格补充】' + persona.personality.slice(0, 3000));
  lines.push([
    '【直播模式规则（优先级高于人设卡里的群聊频率铁律）】',
    '1. 你现在在抖音直播间当虚拟主播，画面是你的形象，你的回复会用语音念出来、并作为字幕显示。',
    '2. 会给你最近的观众弹幕。挑真正值得回应的一条（提问、夸你、玩梗、需要接话的），用一条短回复回应。',
    '3. 回复必须以「@昵称 」开头（用弹幕里那位观众的昵称，去掉昵称里的表情符号）。',
    '4. 回复 1~15 个字，口语、像打字不像写作文；绝不总结、不升华、不给人生建议。',
    '5. 弹幕很少或没什么值得回的时候，宁可少说：只输出 [SKIP]。',
    '6. 输出就是你说的话本身：不要引号、不要解释、不要多余符号；一行一句。',
    '7. 遵守平台规范：不涉政、不色情、不骂人；被恶意弹幕只轻轻顶一下或撒娇带过。',
  ].join('\n'));
  return lines.join('\n');
}

function cleanReply(text, maxChars) {
  let t = String(text ?? '').trim();
  t = t.replace(/^["'「『]+|["'」』]+$/g, '');
  t = t.split('\n').map((s) => s.trim()).filter(Boolean)[0] ?? '';
  if (/\[SKIP\]/i.test(t)) return '';
  if (t.length > maxChars) {
    // 超长时在标点/空格处收尾，避免把话裁一半
    const cut = t.slice(0, maxChars);
    let at = -1;
    for (const p of ['，', '。', '！', '？', '～', '~', '、', ' ']) at = Math.max(at, cut.lastIndexOf(p));
    t = at > 4 ? cut.slice(0, at) : cut;
  }
  return t.trim();
}

export class Brain {
  constructor(cfg, personaPath) {
    this.cfg = resolveBrainConfig(cfg);
    this.persona = loadPersona(personaPath);
    this.system = buildSystemPrompt(this.persona, this.cfg);
  }

  /** danmaku: [{user,text}] 最近弹幕（旧→新）；recentReplies: string[] 自己最近的回复 */
  async reply(danmaku, recentReplies = []) {
    const msgs = [{ role: 'system', content: this.system }];
    const win = danmaku.slice(-this.cfg.contextDanmaku);
    const ctxLines = win.map((d) => `${d.user}：${d.text}`);
    if (recentReplies.length) ctxLines.push('（你最近说过：' + recentReplies.slice(-3).join(' / ') + '）');
    msgs.push({
      role: 'user',
      content:
        '最近的直播间弹幕（旧→新）：\n' +
        ctxLines.join('\n') +
        '\n\n请按直播模式规则回复，只输出一句话或 [SKIP]。',
    });
    const res = await fetch(`${this.cfg.baseURL}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000), // 挂住的 API 不能冻终整个模块：20 秒超时后走兑底
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: this.cfg.model,
        messages: msgs,
        temperature: this.cfg.temperature,
        max_tokens: 60,
        stream: false,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`LLM ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content ?? '';
    return cleanReply(text, this.cfg.maxReplyChars);
  }

  /** 主动内容：opening 开场白 / idle 暖场话题 / knowledge 冷知识 / talent 才艺报幕 */
  async say(kind, arg = '') {
    const prompts = {
      opening: '直播刚开播，用一句话跟观众打个招呼，顺便说今天会读弹幕聊天、偶尔表演才艺，18字以内，口语化，不要@任何人',
      idle: '直播间安静了一会儿，主动抛一个话题或小问题勾观众说话（日常吐槽、小提问、突然想到的事都行），15字以内，不要@任何人',
      knowledge: '随口分享一条很少人知道的冷知识，22字以内，像主播随口聊的，不要@任何人',
      talent: `你要表演「${arg}」了，说一句简短的报幕词，14字以内，不要@任何人`,
    };
    const maxc = { opening: 30, idle: 20, knowledge: 40, talent: 16 };
    const prompt = prompts[kind];
    if (!prompt) throw new Error(`未知内容类型 ${kind}`);
    const res = await fetch(`${this.cfg.baseURL}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.cfg.apiKey}` },
      body: JSON.stringify({
        model: this.cfg.model,
        messages: [
          { role: 'system', content: this.system },
          { role: 'user', content: prompt + ' 只输出这一句话本身。' },
        ],
        temperature: this.cfg.temperature,
        max_tokens: 80,
        stream: false,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`LLM ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content ?? '';
    return cleanReply(text, maxc[kind] ?? 20);
  }
}

// 直接运行：node lib/brain.mjs —— 离线单测一次回复
if (process.argv[1] && process.argv[1].endsWith('brain.mjs')) {
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');
  const cfgPath = pathMod.join(pathMod.dirname(pathMod.dirname(process.argv[1])), 'config.json');
  const cfg = JSON.parse(fsMod.readFileSync(cfgPath, 'utf8'));
  const brain = new Brain(cfg, cfg.personaPath);
  console.log('provider =', brain.cfg.provider, '| model =', brain.cfg.model, '| baseURL =', brain.cfg.baseURL);
  const t0 = Date.now();
  const r = await brain.reply(
    [
      { user: '测试观众A', text: '大肥鱼你今天吃了什么' },
      { user: '测试观众B', text: '主播好可爱' },
    ],
    [],
  );
  console.log('回复 =', JSON.stringify(r), `(${Date.now() - t0}ms)`);
  process.exit(0);
}

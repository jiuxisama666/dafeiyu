// 语音：breeze TTS（fish-soul 同款音色）合成 → ffplay 播放；逐级回退 Edge 在线语音 / Windows 本地 TTS
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolvePython } from './python-path.mjs';

const FFMPEG_CANDIDATES = [
  'E:\\Dafeiyu\\tools\\ffmpeg\\bin\\ffplay.exe',
  'E:\\Dafeiyu\\tools\\ffmpeg\\bin\\ffmpeg.exe',
];

export function loadVoiceConfig(ttsConfigPath) {
  const raw = JSON.parse(fs.readFileSync(ttsConfigPath, 'utf8'));
  const v = raw?.voice ?? {};
  if (!v.ttsApiKey) throw new Error('fish-soul 配置里没有 voice.ttsApiKey，无法用 breeze TTS');
  return {
    baseURL: v.ttsBaseURL || 'https://api.breeze.blue',
    model: v.ttsModel || 'breeze-tts-2-multilingual',
    voice: v.ttsVoice || '',
    apiKey: v.ttsApiKey,
    maxChars: v.maxChars || 60,
  };
}

function findFfplay() {
  for (const p of FFMPEG_CANDIDATES) if (fs.existsSync(p) && p.endsWith('ffplay.exe')) return p;
  return '';
}

/** 去掉 emoji / 变态符号，避免 TTS 念出奇怪东西 */
export function stripForSpeech(text) {
  return String(text ?? '')
    .replace(/@/g, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, '')
    .replace(/[\u{10000}-\u{E01EF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class Voice {
  constructor(cfg, stateDir) {
    this.cfg = loadVoiceConfig(cfg.ttsConfigPath);
    this.edgeVoice = cfg.voice?.edgeVoice || 'zh-CN-XiaoyiNeural';
    this.fallback = cfg.voice?.fallbackWindowsTts !== false;
    this.stateDir = stateDir;
    this.ffplay = findFfplay();
    this.ffmpeg = this.ffplay ? this.ffplay.replace(/ffplay\.exe$/i, 'ffmpeg.exe') : '';
    // 虚拟声卡模式（voice.playback=ffplay）：python sounddevice 精确投到 CABLE Input，
    // 不依赖 Windows 音量混合器的按应用首选项（对退出再启动的应用经常不保持）
    this.cable = cfg.voice?.playback === 'ffplay';
    this.cableRate = 0;
    const pyScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'play-cable.py');
    if (this.cable && fs.existsSync(pyScript)) {
      this.pyScript = pyScript;
      this.python = resolvePython();
      this.pythonOk = !!this.python;
      if (this.pythonOk) {
        try {
          const r = spawnSync(this.python, [pyScript, '--probe'], { encoding: 'utf8', windowsHide: true });
          if (r.status === 0) this.cableRate = parseInt(String(r.stdout).trim().split('|').pop(), 10) || 0;
        } catch { this.cableRate = 0; }
      }
      console.log('[voice] 虚拟声卡路由:', this.pythonOk && this.cableRate > 0 ? `python ✓ rate=${this.cableRate}（失败自动回退 ffplay）` : '不可用（python/sounddevice 缺失），回退 ffplay');
    }
    fs.mkdirSync(stateDir, { recursive: true });
  }

  /** Edge 在线语音（免费、高质量中文音色，桌宠同款小艺） */
  async synthEdge(text) {
    const input = stripForSpeech(text).slice(0, this.cfg.maxChars);
    if (!input) throw new Error('TTS 输入为空');
    const file = path.join(this.stateDir, `tts-edge-${Date.now()}.mp3`);
    const edgeRequire = createRequire(new URL('../package.json', import.meta.url));
    const { MsEdgeTTS, OUTPUT_FORMAT } = edgeRequire('msedge-tts');
    const tts = new MsEdgeTTS();
    await tts.setMetadata(this.edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(input);
    const chunks = [];
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('edge TTS 超时')), 20000);
      audioStream.on('data', (d) => chunks.push(d));
      audioStream.on('error', (e) => { clearTimeout(t); reject(e); });
      audioStream.on('close', () => {
        clearTimeout(t);
        const buf = Buffer.concat(chunks);
        if (buf.length < 200) return reject(new Error(`edge TTS 音频过小 (${buf.length}B)`));
        fs.writeFileSync(file, buf);
        resolve();
      });
    });
    return file;
  }

  async synth(text) {
    const input = stripForSpeech(text).slice(0, this.cfg.maxChars);
    if (!input) throw new Error('TTS 输入为空');
    const file = path.join(this.stateDir, `tts-${Date.now()}.mp3`);
    // BreezeBlue 是 ElevenLabs 兼容：POST /v1/text-to-speech/{voice_id}，头 xi-api-key，回 mp3 字节
    const base = String(this.cfg.baseURL || 'https://api.breeze.blue').replace(/\/+$/, '').replace(/\/v1$/i, '');
    const body = { text: input };
    if (/^(eleven|breeze)/i.test(this.cfg.model || '')) body.model_id = this.cfg.model;
    const res = await fetch(`${base}/v1/text-to-speech/${encodeURIComponent(this.cfg.voice)}`, {
      method: 'POST',
      headers: { 'xi-api-key': this.cfg.apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`breeze TTS ${res.status}: ${errBody.slice(0, 200)}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 200) throw new Error(`breeze TTS 返回过小 (${buf.length}B)，可能不是音频`);
    fs.writeFileSync(file, buf);
    return file;
  }

  /** Windows SAPI 回退：本地合成 wav（声音不同但保证直播不冷场） */
  async synthLocal(text) {
    const input = stripForSpeech(text).slice(0, this.cfg.maxChars);
    const file = path.join(this.stateDir, `tts-local-${Date.now()}.wav`);
    const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${file.replace(/'/g, "''")}'); $s.Speak('${input.replace(/'/g, "''")}'); $s.Dispose()`;
    await new Promise((resolve, reject) => {
      const p = spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore', windowsHide: true });
      p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`SAPI exit ${c}`))));
      p.on('error', reject);
    });
    return file;
  }

  play(file) {
    if (this.cable && this.cableRate > 0 && this.pythonOk) {
      return this.playCable(file).catch(() => this.playFfplay(file));
    }
    return this.playFfplay(file);
  }

  /** 确定性路由：ffmpeg 解码 → 管道 → python sounddevice → CABLE Input（虚拟声卡） */
  playCable(file) {
    return new Promise((resolve, reject) => {
      const py = spawn(this.python, [this.pyScript, '--stdin', String(this.cableRate), '2'], { stdio: ['pipe', 'inherit', 'pipe'], windowsHide: true });
      const ff = spawn(this.ffmpeg, ['-v', 'error', '-i', file, '-f', 's16le', '-ar', String(this.cableRate), '-ac', '2', 'pipe:1'], { windowsHide: true });
      let settled = false;
      const finish = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        try { ff.kill(); } catch {}
        try { py.kill(); } catch {}
        ok ? resolve({ played: true }) : reject(err || new Error('cable play failed'));
      };
      const t = setTimeout(() => finish(true), 60000);
      ff.stdout.pipe(py.stdin);
      py.on('exit', (code) => finish(code === 0, new Error(`cable python exit ${code}`)));
      py.on('error', (e) => finish(false, e));
      ff.on('error', (e) => finish(false, e));
    });
  }

  /** 回退：ffplay 播到系统默认设备 */
  playFfplay(file) {
    return new Promise((resolve, reject) => {
      if (!this.ffplay) return resolve({ played: false, reason: 'no-ffplay' });
      const p = spawn(this.ffplay, ['-nodisp', '-autoexit', '-loglevel', 'quiet', file], { stdio: 'ignore', windowsHide: true });
      const t = setTimeout(() => { try { p.kill(); } catch {} }, 30000);
      p.on('exit', () => { clearTimeout(t); resolve({ played: true }); });
      p.on('error', (e) => { clearTimeout(t); reject(e); });
    });
  }

  /** 合成（三级回退：breeze→Edge→Windows），返回 { file, engine }，不播放 */
  async synthesize(text) {
    let file = null;
    let engine = 'breeze';
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        file = await this.synth(text);
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        if (!/429|GENERATION_CAPACITY/i.test(String(e?.message ?? e))) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    if (lastErr) {
      console.error('[tts] breeze 不可用，尝试 Edge 语音:', String(lastErr?.message ?? lastErr).slice(0, 120));
      try {
        engine = 'edge';
        file = await this.synthEdge(text);
      } catch (e2) {
        console.error('[tts] Edge 语音也不可用，回退 Windows 语音:', String(e2?.message ?? e2).slice(0, 120));
        if (!this.fallback) throw lastErr;
        engine = 'windows-sapi';
        file = await this.synthLocal(text);
      }
    }
    return { file, engine };
  }

  /** 合成 + 本地播放一条语音（CLI/自测用；直播走场景窗口播放） */
  async speak(text) {
    const vr = await this.synthesize(text);
    await this.play(vr.file);
    for (const old of fs.readdirSync(this.stateDir)) {
      if (/^tts-/.test(old)) fs.rmSync(path.join(this.stateDir, old), { force: true });
    }
    return vr;
  }
}

// 直接运行：node lib/tts.mjs [文本]  —— 本地测试合成并播放
if (process.argv[1] && process.argv[1].endsWith('tts.mjs')) {
  const pathMod = await import('node:path');
  const root = pathMod.dirname(pathMod.dirname(process.argv[1]));
  const cfg = JSON.parse(fs.readFileSync(pathMod.join(root, 'config.json'), 'utf8'));
  const voice = new Voice(cfg, pathMod.join(root, 'state'));
  const text = process.argv.slice(2).join(' ') || '来了来了，小肥鱼在这，今天想吃点什么呀';
  console.log('TTS 合成中…');
  const t0 = Date.now();
  const r = await voice.speak(text);
  console.log(`已播放（engine=${r.engine}, ${Date.now() - t0}ms）`);
  process.exit(0);
}

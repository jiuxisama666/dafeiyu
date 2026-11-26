# 确定性音频路由：从 stdin 读原始 PCM (s16le)，精确投到 VB-Cable 的 CABLE Input 输出设备
# 用法:
#   python play-cable.py --probe                 → 打印 CABLE Input 的默认采样率（失败退出码 2）
#   python play-cable.py --stdin <rate> <ch>     → 从 stdin 读 s16le PCM 播放（采样率不匹配退出码 3）
# 不依赖 Windows 音量混合器的按应用首选项（对退出再启动的应用经常不保持）
import sys
import sounddevice as sd


def find_cable():
    """返回 (设备索引, 名称, 默认采样率)，优先 WASAPI 后端"""
    apis = {i: a['name'] for i, a in enumerate(sd.query_hostapis())}
    best = None
    for i, d in enumerate(sd.query_devices()):
        if d['max_output_channels'] <= 0 or 'CABLE Input' not in d['name']:
            continue
        api = apis.get(d['hostapi'], '')
        score = 2 if 'WASAPI' in api else (1 if api else 0)
        if best is None or score > best[0]:
            best = (score, i, d['name'], d['default_samplerate'])
    if best is None:
        return None
    return best[1], best[2], best[3]


def probe():
    r = find_cable()
    if r is None:
        print('CABLE Input device not found')
        return 2
    _, name, rate = r
    print(name + '|' + str(int(rate)))
    return 0


def play_stdin(rate, channels):
    r = find_cable()
    if r is None:
        print('CABLE Input device not found')
        return 2
    idx, name, dev_rate = r
    if abs(dev_rate - rate) > 1:
        print('rate mismatch: device=%d got=%d' % (int(dev_rate), rate))
        return 3
    stream = sd.RawOutputStream(device=idx, samplerate=rate, channels=channels, dtype='int16')
    stream.start()
    frame = channels * 2  # s16le 每采样字节数
    buf = b''
    try:
        while True:
            data = sys.stdin.buffer.read(65536)
            if not data:
                break
            buf += data
            aligned = (len(buf) // frame) * frame
            if aligned:
                stream.write(buf[:aligned])
                buf = buf[aligned:]
        if buf:  # 尾部按帧对齐写入，避免半帧导致异常
            aligned = (len(buf) // frame) * frame
            if aligned:
                stream.write(buf[:aligned])
    finally:
        stream.stop()
        stream.close()
    print('played on #' + str(idx) + ' ' + name)
    return 0


if __name__ == '__main__':
    if len(sys.argv) >= 2 and sys.argv[1] == '--probe':
        sys.exit(probe())
    if len(sys.argv) >= 4 and sys.argv[1] == '--stdin':
        sys.exit(play_stdin(int(sys.argv[2]), int(sys.argv[3])))
    print('usage: play-cable.py --probe | --stdin <rate> <channels>')
    sys.exit(2)

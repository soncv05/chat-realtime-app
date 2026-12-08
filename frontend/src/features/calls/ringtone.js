// Âm báo cuộc gọi tạo bằng WebAudio (không cần file âm thanh)
let context = null;

const audio = () => {
  context ??= new (window.AudioContext || window.webkitAudioContext)();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
};

function beep(ctx, frequency, start, duration, volume) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.02);
  gain.gain.setValueAtTime(volume, start + duration - 0.05);
  gain.gain.linearRampToValueAtTime(0, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration);
}

// Lặp một mẫu âm cho tới khi gọi hàm dừng được trả về
function loop(pattern, periodMs) {
  let stopped = false;
  const play = () => {
    if (stopped) return;
    try {
      const ctx = audio();
      pattern(ctx, ctx.currentTime);
    } catch {
      /* trình duyệt chặn âm thanh khi chưa có thao tác người dùng */
    }
  };
  play();
  const timer = setInterval(play, periodMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

// Chuông cuộc gọi đến: hai nốt vui tai lặp lại
export const playRingtone = () =>
  loop((ctx, t) => {
    beep(ctx, 880, t, 0.18, 0.12);
    beep(ctx, 1175, t + 0.2, 0.18, 0.12);
    beep(ctx, 880, t + 0.6, 0.18, 0.12);
    beep(ctx, 1175, t + 0.8, 0.18, 0.12);
  }, 2500);

// Tiếng "tút" khi đang chờ người kia bắt máy
export const playRingback = () => loop((ctx, t) => beep(ctx, 440, t, 1, 0.05), 3000);

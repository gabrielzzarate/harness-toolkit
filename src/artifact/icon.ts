/**
 * The Dock icon, drawn at load: a dark tile with three catalog rows and an
 * orange star for favorites, in the app's own accent.
 */
export function drawIcon(): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#1f1f1d';
  g.beginPath();
  g.roundRect(12, 12, 232, 232, 54);
  g.fill();
  g.fillStyle = '#ececea';
  for (const [y, w] of [
    [72, 132],
    [118, 104],
    [164, 84],
  ] as const) {
    g.beginPath();
    g.roundRect(52, y, w, 22, 11);
    g.fill();
  }
  star(g, 190, 175, 30, '#fb923c');
  return canvas.toDataURL('image/png');
}

function star(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? r * 0.45 : r;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    g.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
  }
  g.closePath();
  g.fill();
}

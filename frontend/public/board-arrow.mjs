export function drawArrow(canvas, move, color) {
  canvas.hidden = !move;
  if (!move) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  const squareSize = canvas.width / 8;
  function point(square) {
    const file = square.charCodeAt(0) - 97 + 0.5;
    const rank = Number(square[1]) - 0.5;
    return color === 'b' ? [(8 - file) * squareSize, rank * squareSize] : [file * squareSize, (8 - rank) * squareSize];
  }
  const [x, y] = point(move.from);
  const [endX, endY] = point(move.to);
  const distance = Math.hypot(endX - x, endY - y);
  const head = squareSize * 0.3;
  const tail = squareSize * 0.18;
  const halfWidth = squareSize * 0.075;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.save();
  context.translate(x, y);
  context.rotate(Math.atan2(endY - y, endX - x));
  context.beginPath();
  context.moveTo(tail, -halfWidth);
  context.lineTo(distance - head, -halfWidth);
  context.lineTo(distance - head, -head * 0.65);
  context.lineTo(distance, 0);
  context.lineTo(distance - head, head * 0.65);
  context.lineTo(distance - head, halfWidth);
  context.lineTo(tail, halfWidth);
  context.closePath();
  context.lineJoin = 'round';
  context.lineWidth = squareSize * 0.039;
  context.strokeStyle = '#fff9df';
  context.fillStyle = '#286548';
  context.stroke();
  context.fill();
  context.restore();
}

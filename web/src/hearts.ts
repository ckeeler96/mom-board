/** A few little hearts fly out of something she just checked off. */
export function hearts(from: Element) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = from.getBoundingClientRect();
  const colors = ["--accent", "--petal-2", "--petal-3"];
  for (let i = 0; i < 8; i++) {
    const heart = document.createElement("i");
    heart.className = "flying-heart";
    heart.setAttribute("aria-hidden", "true");
    heart.style.left = `${box.left + box.width / 2 - 6}px`;
    heart.style.top = `${box.top + box.height / 2 - 6}px`;
    heart.style.background = `var(${colors[i % 3]})`;
    document.body.append(heart);
    const angle = (i / 8) * 2 * Math.PI + 0.3;
    const reach = 30 + (i % 3) * 10;
    const [x, y] = [Math.cos(angle) * reach, Math.sin(angle) * reach - 14];
    heart.animate(
      [
        { transform: "scale(.2)", opacity: 1 },
        { transform: `translate(${x}px, ${y}px) rotate(${x}deg) scale(1.1)`, opacity: 1, offset: 0.6 },
        { transform: `translate(${x * 1.15}px, ${y + 16}px) rotate(${x * 1.5}deg) scale(.7)`, opacity: 0 },
      ],
      { duration: 800, easing: "cubic-bezier(.2, .8, .4, 1)" },
    ).onfinish = () => heart.remove();
  }
}

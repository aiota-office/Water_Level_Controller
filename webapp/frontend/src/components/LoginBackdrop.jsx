// Moving background for the login pages: glowing blobs in the role's colour and rising bubbles.
export default function LoginBackdrop() {
  return (
    <div className="lg-bg" aria-hidden="true">
      <i className="blob b1" /><i className="blob b2" /><i className="blob b3" />
      {Array.from({ length: 12 }, (_, i) => (
        <span key={i} className="bubble" style={{ "--x": `${(i * 41 + 7) % 100}%`, "--s": `${6 + ((i * 5) % 14)}px`, "--d": `${10 + ((i * 7) % 9)}s`, "--t": `${-((i * 4) % 15)}s` }} />
      ))}
    </div>
  );
}

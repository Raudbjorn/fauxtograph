export function Logo({ size = 28 }: { size?: number }) {
  return (
    <img
      src="/logo.png"
      alt="Fauxtograph"
      height={size}
      style={{
        height: size,
        width: "auto",
        display: "block",
        objectFit: "contain",
      }}
    />
  );
}

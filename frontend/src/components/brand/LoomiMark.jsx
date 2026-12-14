/*
 * Loomi logo mark. Uses /public/loomi-logo-mask.svg as a mask and paints it:
 *   light theme -> espresso brown  #503424
 *   dark theme  -> light tan       #E6D3BD  (dark brown would vanish on the dark background)
 * To force brown everywhere, remove the `dark:bg-[#E6D3BD]` class.
 * Pass `color="#f4efe6"` to override the theme colours (used on the login page).
 */
const MASK = "url('/loomi-logo-mask.svg')";

export default function LoomiMark({ size = 56, className = '', label = 'Loomi', color }) {
  return (
    <span
      role="img"
      aria-label={label}
      className={`inline-block flex-none bg-[#503424] dark:bg-[#E6D3BD] ${className}`}
      style={{
        width: size,
        height: size,
        ...(color ? { backgroundColor: color } : null),
        WebkitMaskImage: MASK,
        maskImage: MASK,
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
      }}
    />
  );
}
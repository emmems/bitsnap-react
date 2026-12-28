import { useId } from "react";
import type { SocialProvider } from "./useSocialStart";

/**
 * The providers' own artwork, unchanged in shape and colour; each may only be
 * replaced by a newer file from the same place:
 * - Google, "G" with the colour gradient on white, 20 px:
 *   https://developers.google.com/identity/branding-guidelines
 * - Apple, "Logo - SIWA - Left-aligned - Black - Medium", as high as the button:
 *   https://developer.apple.com/design/resources/ (Sign in with Apple)
 * - Facebook, primary logo, 20 px:
 *   https://about.meta.com/brand/resources/facebook/logo/
 */
export function ProviderLogo({ provider }: { provider: SocialProvider }) {
  if (provider === "google") return <GoogleLogo />;
  if (provider === "apple") {
    return (
      <svg aria-hidden="true" width="31" height="44" viewBox="0 0 31 44" fill="#000">
        <path d="M15.71 14.88C16.57 14.88 17.64 14.3 18.28 13.53C18.86 12.83 19.29 11.85 19.29 10.87C19.29 10.74 19.27 10.61 19.25 10.5C18.29 10.54 17.15 11.14 16.46 11.95C15.92 12.57 15.42 13.53 15.42 14.52C15.42 14.67 15.44 14.81 15.46 14.86C15.52 14.87 15.61 14.88 15.71 14.88ZM12.69 29.5C13.86 29.5 14.38 28.71 15.84 28.71C17.33 28.71 17.65 29.48 18.96 29.48C20.24 29.48 21.1 28.29 21.91 27.13C22.81 25.8 23.19 24.5 23.21 24.44C23.13 24.41 20.67 23.41 20.67 20.6C20.67 18.16 22.61 17.06 22.72 16.97C21.44 15.14 19.49 15.09 18.96 15.09C17.52 15.09 16.35 15.96 15.61 15.96C14.82 15.96 13.77 15.14 12.52 15.14C10.15 15.14 7.75 17.1 7.75 20.79C7.75 23.09 8.64 25.51 9.74 27.08C10.69 28.41 11.51 29.5 12.69 29.5Z" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="100 100 500 500">
      <path
        fill="#0866FF"
        d="M600 350C600 211.9 488.1 100 350 100C211.9 100 100 211.9 100 350C100 467.2 180.7 565.6 289.6 592.6L289.6 426.4L238.1 426.4L238.1 350L289.6 350L289.6 317.1C289.6 232 328.1 192.6 411.7 192.6C427.5 192.6 454.8 195.7 466 198.8L466 268C460.1 267.4 449.9 267.1 437.1 267.1C396.1 267.1 380.3 282.6 380.3 323L380.3 350L461.9 350L447.9 426.4L380.3 426.4L380.3 598.2C504.1 583.2 600 477.8 600 350"
      />
      <path
        fill="#fff"
        d="M447.9 426.4L461.9 350L380.3 350L380.3 323C380.3 282.6 396.1 267.1 437.1 267.1C449.9 267.1 460.1 267.4 466 268L466 198.8C454.8 195.7 427.5 192.5 411.7 192.5C328.1 192.5 289.6 232 289.6 317.1L289.6 350L238.1 350L238.1 426.4L289.6 426.4L289.6 592.6C308.9 597.4 329.2 600 350 600C360.3 600 370.4 599.4 380.3 598.2L380.3 426.4Z"
      />
    </svg>
  );
}

/** Colours that melt into each other inside the letter: a ring of colour, and blurred spots over it. */
function GoogleLogo() {
  // An id per logo, with only the characters `url(#...)` takes in every browser.
  const id = `bs-google-${useId().replace(/\W/g, "")}`;
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="10 10 20 20" fill="none">
      <clipPath id={id}>
        <path d="M29.399 18.181H19.985V22.044H25.36C25.129 23.294 24.429 24.36 23.368 25.071C22.475 25.672 21.327 26.021 19.985 26.021C17.386 26.021 15.182 24.267 14.395 21.9C14.195 21.299 14.085 20.66 14.085 19.998C14.085 19.337 14.195 18.697 14.395 18.096C15.182 15.731 17.386 13.976 19.985 13.976C21.452 13.976 22.767 14.482 23.804 15.471L26.665 12.606C24.936 10.991 22.679 10 19.985 10C16.083 10 12.705 12.241 11.062 15.508C10.383 16.859 10 18.383 10 19.999C10 21.616 10.383 23.14 11.062 24.491C12.705 27.76 16.083 30 19.985 30C22.68 30 24.948 29.114 26.602 27.586C28.489 25.845 29.573 23.27 29.573 20.227C29.573 19.518 29.513 18.835 29.399 18.183V18.181Z" />
      </clipPath>
      <filter id={`${id}-blur`} filterUnits="userSpaceOnUse" x="4" y="4" width="40" height="32" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation="1" />
      </filter>
      <g clipPath={`url(#${id})`}>
        <foreignObject x="5.682" y="5.793" width="28" height="28">
          <div
            style={{
              height: "100%",
              background:
                "conic-gradient(from 45deg,#ff4641 4deg,#3186ff 39deg,#3186ff 72deg,#00a5b7 97deg,#0ebc5f 121deg,#0ebc5f 155deg,#6cc400 179deg,#fc0 204deg,#ffd314 227deg,#fc0 252deg,#ff6a2b 273deg,#fd4641 289deg,#ff4641 360deg)",
            }}
          />
        </foreignObject>
        <g filter={`url(#${id}-blur)`}>
          <ellipse cx="20.05" cy="20.241" rx="5.396" ry="2.835" transform="rotate(24.447 20.05 20.241)" fill="#3186FF" />
          <ellipse cx="33.354" cy="18.216" rx="7.439" ry="3.094" fill="#3186FF" />
        </g>
        <ellipse cx="25.274" cy="16.22" rx="7.409" ry="2.378" fill="#FF4641" filter={`url(#${id}-blur)`} />
        <ellipse cx="29.543" cy="12.927" rx="7.409" ry="2.378" fill="#FF5B8B" filter={`url(#${id}-blur)`} />
        <ellipse cx="24.482" cy="19.878" rx="8.506" ry="3.11" fill="#3186FF" filter={`url(#${id}-blur)`} />
        <ellipse cx="25.184" cy="14.02" rx="4.539" ry="2.378" transform="rotate(-28.66 25.184 14.02)" fill="#FF4641" filter={`url(#${id}-blur)`} />
      </g>
    </svg>
  );
}

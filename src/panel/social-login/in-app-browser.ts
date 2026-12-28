/**
 * Whether the page runs in the browser window of another app (Instagram,
 * Facebook and the like). Google refuses to sign in there, so no buttons are
 * offered. A guess from the `User-Agent`: named apps, an Android WebView
 * (`; wv)`), and an iPhone or iPad page view, which leaves out `Safari/`.
 */
export function isInAppBrowser(userAgent: string): boolean {
  return (
    /\bFB(?:AN|AV|_IAB|IOS)\b|Instagram|Threads|Barcelona|Messenger|WhatsApp|BytedanceWebview|musical_ly|TikTok|Snapchat|Pinterest\/|LinkedInApp|\bLine\/|MicroMessenger|Twitter|; wv\)/i.test(
      userAgent,
    ) || (/iPhone|iPad|iPod/.test(userAgent) && !/Safari\//.test(userAgent))
  );
}

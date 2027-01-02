# Bitsnap Checkout

## Instructions for coding agents

Read [AGENTS.md](./AGENTS.md) before integrating this package. Follow the
[Next.js](https://docs.bitsnap.pl/en/guides/nextjs/) or
[Astro](https://docs.bitsnap.pl/en/guides/astro/) recipe. Keep API keys and webhook
secrets on the server.

The library is designed to provide a complete e-commerce checkout solution that can be easily integrated into web applications, with focus on:

- User experience
- Payment processing
- Cart management
- Product management
- Webhook support

It uses modern React patterns and libraries like:

- React Query for data fetching
- Zod for schema validation (`bitsnap-react/models`; the cart uses small built-in checks)
- Protocol Buffers for data serialization
- Tailwind CSS for styling (the cart has its own hand-written stylesheet, `cart.css`)

## Express checkout: InPost Pay and Revolut Pay (since 1.29.0)

The cart-aware express buttons are additive: a shop that does not enable the
providers sees no change, older SDK versions keep working with the new backend,
and this SDK hides a button when an older backend does not implement the express
API (404/501) or the provider is not available.

```tsx
"use client";

import { InPostPayButton, RevolutPayButton, setProjectID } from "bitsnap-react";

setProjectID(projectID);

// A product page: the first click adds the product to the Bitsnap cart.
<InPostPayButton projectID={projectID} productId={variant.id} quantity={1} locale="pl" />

// A cart page, including the SDK's own cart:
<RevolutPayButton projectID={projectID} locale="pl" />;
```

Inside `<BitsnapCheckout>` both buttons render in the express area of the cart
drawer when the backend reports them available. `items` lets a custom cart
layout pass its lines instead of using the Bitsnap cart. Provider scripts load
lazily in the browser only; server rendering outputs no clickable button.

The browser cart is uploaded to a durable, server-priced cart before a provider
starts. Updates carry the revision they saw. A stale tab is reconciled with a
three-way merge against the last confirmed lines: disjoint edits are combined,
and a line both sides changed differently is reported as a cart conflict
instead of being overwritten. The cart token stays in `localStorage` scoped to
the project, host and environment. Cancel and failure keep the cart. Only a
server-confirmed payment removes the purchased lines, with the quantities the
order really has, so products added while paying survive; the next attempt
starts a new cart from what is left.

Delivery is quoted through the public pre-order API and sent with both the
availability call and the provider start, so a deliverable cart is never
mounted with zero shipping. If the quote is unavailable the express buttons stay
hidden and the regular checkout remains the fallback. Revolut Pay express does
not collect a shipping address, so its button is hidden for a cart that needs
delivery.

Revolut Pay is confirmed by `revolut/status` (webhook-authoritative), never by
the widget's `success` event. InPost Pay runs the official widget with the
documented `merchantClientId`, basket binding key and basket events; its
`orderCreated` event is only a hint to ask `inpost/status`, and the cart is
cleared only after the signed server-side order state confirms it.

New texts: `expressPending`, `expressConfirmed`, `expressFailed`,
`expressCancelled`, `expressLoadFailed`, `expressCartUnavailable`,
`expressCartConflict`, `expressPriceChanged`, `expressProductUnavailable` (EN/PL
defaults, overridable through `texts`).

## 1.63.0

- **Amounts that wait show it.** While the server counts a new price (a changed quantity, a coupon code, the buyer's own
  discounts), a pulsing bar stands in the place of each amount that is not known yet, and the new amount fades in. The
  lines of the footer stay where they are. Before, the cart went back to the price without the code for that moment. The
  bars take the `skeleton` colour token and stand still for a buyer who asks for reduced motion.

## 1.62.0

- **Coupon links.** A link to your site with `?coupon=CODE` puts the code in the cart. The drawer shows what it takes off,
  or why it does not work yet and how much is missing, and the buyer can remove it. The code leaves the cart after a paid
  order or a day after the last link. See [Coupon links](#coupon-links-since-1620).
- **Changed: a code for chosen products in Apple Pay and Google Pay.** The discount needs a cart with nothing but those
  products, as on the order page. Before, such a code took the discount off the whole cart, also off other products.
- **Changed: `couponCode` always gives a real discount.** The checkout then opens the Bitsnap order page, also in a shop
  that goes straight to the page of its payment gateway without a code.
- **Changed: Apple Pay and Google Pay open only with the server's total of this cart**, with a code or without one. Until
  then the button is dimmed; without a total there is none, and the checkout works. Goods that no delivery method of the
  shop can bring have no wallet button: the server refuses such a payment. Goods that are not sent ask for the e-mail and
  show the final amount from the start.
- **Changed: an `<ApplePayButton>` or `<GooglePayButton>` on a page pays for its own `items`** and leaves the cart alone.
  Before, it put its items in the place of the cart, and emptied it after the payment. For a cart you build yourself, set
  `isCart`: the paid items then leave the cart.
- **Changed: what the buyer picks in the sheet stays in the sheet.** The country, the delivery and a code typed there are
  about that one payment. Nothing of it is written to the cart, also when the page closes in the middle.
- **Fixed: a delivery with the same name is not taken for the chosen one.** Bitsnap says whether it is still the delivery the
  sheet was opened with; if not, nothing is charged and the buyer picks again.
- **Fixed: nothing is said about a delivery that nobody needs or promised.** A cart of goods that are not sent has no delivery
  in the note under its total, and InPost Pay and Revolut Pay get no delivery time when the shop has set none.
- **Fixed: a payment is about the lines the sheet was opened with.** Lines changed meanwhile, for example in another tab,
  stop the payment and stay in the cart. A paid order takes exactly its own lines out.
- **Fixed: an accepted payment is not a paid order.** The cart and the code stay until the order is paid, also when the bank
  shows no page of its own. The button then says that the payment is being confirmed. When that takes long, the text asks the
  buyer not to pay again, and the cart is emptied later by itself. `apple_pay_result` says `success` only for a paid order.
- **Fixed: one payment at a time.** Bitsnap keeps every payment of a purchase: Apple Pay, Google Pay, InPost Pay, Revolut
  Pay and those of the order page. While one of them can still go through, it takes no other, whatever tab or page asks. One
  message names the payment, says where it stands and what the buyer can do: check it, complete it, or pay another way. The
  last one first cancels the earlier payment; when that cannot be confirmed, the buyer reads that both can be charged. How a
  payment ended, what the buyer reads and what they may do is only what Bitsnap answers. Against a Bitsnap that does not
  know this yet, the text says that it is not known, never that a payment failed. The browser keeps the id of the purchase
  and the last answer under `bitsnap-purchase` in `localStorage`, for 30 days after the last thing that happened to it.
- **Fixed: what was bought leaves the cart, whatever way it was paid.** Bitsnap names the lines and quantities of the order,
  also when they were changed on the order page or in the InPost app. They leave the cart once, with the code of the link,
  whoever hears of the payment first. What was added later stays. The cart keeps what it handed over to a purchase in
  `handed` of the `checkout` record in `localStorage`.
- **An order for a transfer or for cash on delivery is said in the cart**, with a link to it, instead of an empty cart alone.
- **Smaller bundles.** The package carries only the methods of the Bitsnap API that it calls.
- **Fixed: the amount, its currency and the code belong to the open sheet.** When the code or the country of the cart is
  changed from outside meanwhile, nothing is charged before the buyer agrees again.
- **Fixed: a refused card is not a success.** When only another page of the payment provider is left, the sheet says so and
  the buyer opens it themselves.
- **Fixed: deliveries in the sheets.** Goods for a pickup point are not paid without one. The sheet offers the chosen delivery,
  one of each kind and then the nearest points. All lines of the address reach the order.
- **Fixed: Google Pay takes the payment inside its sheet**, as Google asks for with a delivery (`PAYMENT_AUTHORIZATION`). A
  refused card, a changed price or a delivery that is gone is said there, and the buyer can try again.
- **Fixed: Google Pay opens for goods that are not sent**, such as e-books and services. Google refused the request of 1.61
  and older for them, so a press on the button ended with an error.
- **Fixed: the text under the button says why** nothing was paid: the price changed, the cart changed, no delivery to this
  address, or it did not work. It stays when the button goes away. When no answer comes to the payment, the cart does not
  say that it failed: it asks about the order and then says what happened. New keys of `texts`: `walletCartChanged`,
  `walletNoDelivery`, `walletFree`, `walletChecking`, `walletUnchecked`, `walletCodeInvalid`, `walletSubtotal`,
  `walletNewPrice` (with `{amount}`), `walletMethodGone`, `walletAsking`, `walletAtBank`, `walletOtherPage`,
  `walletTwice`, `walletEnded`, `walletNoPoint`, `walletFinish`, `walletAnotherWay`, `walletCheck`, `walletContact`,
  `walletCodeUnchecked`, `walletDeliveryReplaced`, `walletEarlier`, `walletMayPass`, `walletAcceptedToo`, `walletPaidTwice`,
  `walletPaidAndPlaced`, `walletPaidTwiceAndPlaced`, `walletPlaced`, `walletPlacedTwice`, `walletUnconfirmed`, `walletOrder`,
  `paymentCard`, `paymentOnline`, `paymentPaid`, `paymentLater`, `paymentAccepted`, `paymentOpen`. New words:
  `expressPendingLong`, `expressFailed`.
- **Fixed: the lines of the sheets.** Google Pay shows the price of the whole line and the discount as a minus, in the
  buyer's language; both sheets add up to their total, also when the page still has an older price. Apple Pay shows the name
  of the shop next to the total, and real dates of a delivery only when the shop has set its days.
- **Fixed: a phone on its side** shows why the goods cannot be delivered, with "Check again" when that was not known.
- **Fixed: your statistics** get no false "removed from cart" and "added to cart" from a press on Apple Pay any more.
- **Every parcel on the order page of the customer panel.** An order sent in several parcels shows each number with its own
  copy button, and a link to the carrier's page when Bitsnap knows the carrier. Before, only one number was shown.
- **Fixed: too many orders from one address in a short time.** An Apple Pay or Google Pay payment that Bitsnap refuses for it
  says at once that the payment did not work, and nothing was charged.
- **New event `bitsnap:cart-paid`** on `window` after an order is paid, with `detail: { projectID, code }`.

## 1.61.0

- **`PanelLogin` has a lighter look:** one centred column on the page instead of a card. The colours and the logo of the
  shop work as before. The sentence about the code now stands under the e-mail field, where messages appear.
- **Google, Apple and Facebook are icons in one row, always above the form.** Their names are the tooltip and what a
  screen reader says. The page keeps room for the row while it asks for the providers, so the form does not move; when
  there are none, the room goes above the logo. The note about the provider is at the foot of the page.
- **New prop `socialProviders`** of `PanelLogin`: the providers, when the page knows them already, so it does not wait.
- The question "Masz już kod?" before the link "Mam już kod" is gone; `texts.haveCodePrompt` brings it back.
- The text `socialDividerBelow` has no use any more. The key is still accepted.
- **Consent script:** `data-position="bar"` shows a slim bar at the bottom edge, and `data-short-description` its text.
  See [A slim bar](#a-slim-bar-since-1610). Every other position looks as before.

## 1.60.1

- **Live chat:** up to four suggestion buttons under the greeting, set by the shop in the Bitsnap dashboard. A click
  sends the text at once as the visitor's first message. See [Live chat](#live-chat-bitsnap-reactlive-chat).

## 1.60.0

- **Sign in with Google, Apple or Facebook.** `PanelLogin` shows "Continue with ..." for the providers Bitsnap has turned
  on, next to the code from the e-mail. It needs your site's address in the project settings. `socialLogin={false}`
  leaves only the code. See [Sign in with Google, Apple or Facebook](#sign-in-with-google-apple-or-facebook-since-1600).
- **Connected accounts** in the all-shops panel: the customer sees and disconnects them on the "Konto" screen.
- **Fixed: a login page without "login" in its address no longer reloads for ever.** After a sign-in on
  `/?page_id=12` or `/moje-konto/logowanie` the customer goes back to the page of the panel that sent them there, or to the
  address of the new `setPanelURL("/moje-konto")`. When neither is known, the page says who is signed in, with a link to
  the front page and "Sign out". Addresses like `/panel/login` work as before.
- A login page on a host such as `login.example.com` stays on that host after a sign-in.
- New keys of `texts` in `PanelLogin`, all optional: `social...`, `signedInTitle`, `signedInAs` (`{email}`),
  `signedInHome`, `signOut`.

## 1.59.5

- **Live chat:** the corners follow the corner radius of the shop's branding in the Bitsnap dashboard: the panel, the
  messages, the buttons, the avatar, the chat button and the proactive message. 0 makes the whole chat sharp.

## 1.59.4

- **Live chat:** the privacy notice (why the shop processes the data, how long messages are kept, the shop's privacy
  policy) is now the first message of the chat, followed by the greeting. It no longer takes space above the text field.

## 1.59.3

- The analytics script sends the shop search events (`shop_search_performed`, `shop_search_zero_results`,
  `shop_search_result_clicked`) and the events of the quote configurators of shops hosted by Bitsnap. Until now it did
  not know their names and dropped them in the browser.

## 1.59.2

- **Live chat:** a reply waits behind typing dots until at least 500 ms after the visitor's message, and enters with a
  short animation. Several replies come one after another. History appears at once. With `prefers-reduced-motion` the
  wait stays, without the animation.
- **Live chat:** the typing dots of the first greeting are visible again (the bubble was empty).

## 1.59.0

- **Your analytics tools on your own site.** `<BitsnapCheckout analyticsTools>` runs the tools you connected in the
  Bitsnap dashboard (Google Analytics and others) after the visitor's consent. Off by default: turn it on only when
  your site does not report to the same tool itself. `loadAnalyticsTools` and `reportShopEvent` in
  `bitsnap-react/analytics` cover pages without the cart and your own product page. See
  [Your analytics tools](#your-analytics-tools-google-analytics-and-others-since-1590).
- After an analytics consent, order requests carry `X-Bitsnap-Analytics`, so a paid order reaches your tools as the
  same visitor.

## 1.54.0

- **AI in live chat.** Visitors see who is replying, can open a verified offer
  and can ask the shop team to take over.
- **Private files.** Visitors see who can read a file before they send it.
  The panel and proactive messages use the shop logo when no avatar is set.

## 1.53.0

- **Proactive chat messages.** The shop chat can speak first: a short bubble
  above the chat button, or a question with up to two ready answers
  (`replies`). Triggers: page, element in view, scroll depth, a window event,
  or a direct call. Configure them in HTML, JavaScript or React. See
  [Live chat](#live-chat-bitsnap-reactlive-chat).
- **New subpath `bitsnap-react/live-chat`**: `BitsnapLiveChat`,
  `LiveChatMessage` and `useLiveChat`.
- `window.BitsnapChat` gains `showMessage`, `addMessage` and `dismissMessage`,
  and `open` takes `{ message, draft }`. Calls made before the script loads go
  to `window.BitsnapChatQueue`.
- **Typing dots and an avatar.** A message, and the first greeting in the panel,
  arrive after about a second of typing dots. A picture can stand beside them:
  the shop's (`look.avatarUrl` in the chat config) or one per message (`avatar`).
- A shop without messages loads nothing new
  besides a slightly larger `bitsnap-chat.js`.

## 1.52.0

- **Newsletter forms on your own site**: `bitsnap-react/newsletter` with
  `useNewsletterForm` (sign-up with a confirmation e-mail), `useNewsletterUnsubscribe`
  and `FormCaptcha`. You draw the form, Bitsnap keeps the consent and sends the
  e-mails. See [Newsletter](#newsletter).
- **Your own contact form is now complete**: `useContactForm` returns `captcha`,
  and `bitsnap-react/contact` exports `FormCaptcha` to show it. The hook also takes
  `locale`. After a refused security check the form always starts a new one.

## 1.51.0

- **The consent banner has a clear main button.** "Reject all" is now outlined
  and stands to the left of the filled "Accept all", and "Settings" is an
  underlined text button. "Reject all" keeps the same size, font, row and
  layer, and full text contrast. In the settings layer only the order changes.
  The two buttons stay side by side on phones from 320 px at normal text size.
- **New option for equal buttons.** `config: { equalButtons: true }`, or
  `data-equal-buttons="true"` on the script tag, fills "Reject all" in the
  first layer exactly like "Accept all". Some EU authorities (Austria, Italy,
  France) want equal buttons, and this option gives them. The project config
  can carry `equalButtons` too; the page's own value wins, also when it is
  `false`.
- **This look is not opt-in.** 1.51.0 fits every `^1.x` range, so a site gets
  the new buttons when it next refreshes its lockfile. Set `equalButtons` if
  you need equal buttons.
- Visitors who already chose are not asked again, neither after the upgrade
  nor when `equalButtons` changes.
- Upgrades `@bitsnap/core` to `^0.4.0`.

## 1.50.0

- Upgrades `@bitsnap/core` to `^0.3.1`: the consent banner defaults to `center`,
  inherits shop branding (`ConsentBranding`, `useBranding`), keeps optional
  choices explicit (switch only for optional categories, fixed label for
  necessary), orders settings buttons as `Accept all`, `Reject all`,
  `Save choices` (final filled), moves the privacy link into `.foot`, links
  `Powered by Bitsnap` to `https://bitsnap.pl/` with `noopener noreferrer`,
  and adjusts custom accents for WCAG contrast.
- Consent embed (`embed/consent.js`) supports `data-position="center"`,
  `data-branding` (JSON object into `config.branding`), and `data-services`
  (JSON array into `config.services` in `data-preview="on"` mode only),
  gracefully ignoring malformed values without spreading untrusted input.
- Re-exports `ConsentBranding` from `bitsnap-react/consent`.

## 1.49.0

- The first published version with everything listed under 1.48.0 and with the
  lesson checks listed under 1.47.0. The published 1.47.0 carries only the
  playback coverage of lesson videos.
- **Open task.** A lesson check can hold a written answer marked against the
  author's criteria. The learner sees the criteria first, writes up to the
  question's limit, and gets "Sprawdzamy", the marked criteria with an
  optional hint, or "Czeka na sprawdzenie" when the author has to look at it.
  An answer sent back can be corrected; the draft is kept per attempt.
- `bitsnap-react/course-core` exports the session, rules and texts of the open
  task and its polling (`createOpenTaskSession`, `pollSubmission`,
  `nextPollDelay`, `watchSubmission`), so an Expo app can draw it itself.

## 1.48.0

- **Questions inside the lesson.** A lesson whose check places questions in
  its text (`Lesson.body`, from `PanelLesson.body` of `GetLesson`) shows a
  "Sprawdź się · 1 z 2" card right after the paragraph the seller picked, and
  the questions of `Lesson.videoQuestionIds` right after the video. The player
  renders the pieces the server cut; it parses no HTML. Each `html` piece is
  sanitized by the server and again in the browser, as `contentHtml` is. An
  empty `body` renders `contentHtml` as before; a segment or question kind
  this build does not know is skipped.
- A card grades its answer on the server (`getAnswerFeedback`) and shows the
  verdict of the check in place ("Dobrze!" / "Nie tym razem", the correct
  answer, "Dlaczego:") with "Czytaj dalej". The first answer counts: there is
  no retry inside the lesson. Too many answers at once (`rate_limited`) show
  "Za dużo odpowiedzi w krótkim czasie. Odczekaj chwilę i spróbuj ponownie."
  with a retry button.
- The end card lists only the questions that are not placed. When every
  question is placed, it appears once the attempt is stored, as its summary
  ("2 z 2 dobrze", "Powtórz sprawdzian" runs every question).
- A text lesson with unanswered cards: the bar says "Odpowiedz na 2 pytania"
  (scrolls to the first one; plural forms) with "Pomiń pytania", which
  completes the lesson as "Ukończ i przejdź dalej" does. A lesson with a video
  keeps "Ukończ i przejdź dalej" and only mentions the questions. The bar
  never covers a card's "Sprawdź": the lesson keeps the bar's measured height
  free under its content and as the scroll margin of every card control.
- Answering the last card completes the lesson once (`saveProgress` with
  `completed: true`), right or wrong, in a text lesson and in one with a video.
- One attempt per check, one `submitTest` with the full answer set: right
  after the last card when nothing is left for the end card, together with
  the end card's answers otherwise. A card left unanswered is not sent.
- `PanelCourse` takes an `answerStore` (default: `sessionStorage` of the tab):
  card answers come back after a reload until the attempt is stored. Every
  store call may fail; the lesson works without it. Adapters:
  `createSessionAnswerStore`, `createStorageAnswerStore`,
  `createMemoryAnswerStore`; a React Native app can pass AsyncStorage (methods
  may return promises).
- **New subpath `bitsnap-react/course-core`**: the DOM-free part of the course
  view, for clients that render a course themselves (the Expo app). Named
  exports only: types, `createCourseClient(transport)` and
  `createCourseDataSource`, the progress and answer rules, the inline rules
  (`splitCheckQuestions`, `inlineAnswerEvent`, `answerSet`, `checkVersion`),
  texts with plural forms (`questionCountText`, `answerPromptText`), the
  `AnswerStore` contract (`answerStoreKey`, `safeAnswerStore`). No React, no
  DOM.
- Stored answers are keyed by learner (the course access id), check and
  check version: the server's `version` (`v<n>`) when it sends one, a content
  hash otherwise (it ignores the order of shuffled items). A full set
  that came back after a reload is never stored by itself: the lesson shows
  "Wynik nie został zapisany" with "Zapisz wynik".
  Upgrade note: once the server sends `version`, the key moves from the
  content hash to `v<n>`, so answers kept in a tab (`sessionStorage`) before
  the rollout are not found once; the learner answers those questions again.
- **Turnstile on tests.** When the server marks a test or a lesson check
  `attemptTokenRequired`, the first answer of an attempt waits for one
  Cloudflare Turnstile check (`/challenge?action=lms_test_start`, framed
  invisibly, prepared when a question gets the focus; a sheet "Potwierdź, że
  to Ty" opens only when the learner has to click and an answer is waiting,
  so tabbing through a lesson never opens it). The player then calls `StartTestAttempt` and sends the attempt
  token with every `GetAnswerFeedback` and `SubmitTest` of the attempt; it
  renews the token before it expires and, after `captcha_required`, runs the
  check again and retries once. With `captchaEnforced: false` a failed check
  goes on without a token. An enforced test with no solver or a data source
  without `startTestAttempt` (an Expo or custom one included) fails with
  `captcha_invalid` and sends nothing: no enforced answer leaves without a
  token; a disposed attempt (the view closed)
  rejects and sends nothing. Pass a stable `captchaSolver`. A failure never loses answers: they stay on screen
  and in the `AnswerStore`, with a retry. An older server (no fields) works as
  before. `PanelCourse` takes `captchaSolver` (`(request) => Promise<token>`)
  to replace the web solver; `course-core` exports `createTestAttempt`,
  `attemptGate` and the `CaptchaSolver` type for clients with their own view
  (a WebView of the challenge page); `CaptchaRequest.needed` resolves once an
  answer waits, so such a client shows its interactive step only then. `CourseDataSource` gains the optional
  `startTestAttempt` and an `options.attemptToken` on `getAnswerFeedback` and
  `submitTest`; new error codes `captcha_required`, `captcha_invalid`.
- New types `LessonSegment`, `Lesson.body`, `Lesson.videoQuestionIds`,
  `LessonCheck.inlineCount`, `attemptTokenRequired`, `captchaEnforced`,
  `captchaContext` and `version` on `Test` and `LessonCheck`; new optional
  texts `inline*`, `errorRateLimited`, `captchaTitle`, `captchaBody` and
  `errorCaptcha`.

## 1.47.0

- **Lesson check in the course view.** A lesson with a published check
  (`Lesson.check`, from `PanelLesson.check` of `GetLesson`) shows a card under
  its content ("Sprawdzian po lekcji · 4 pytania · ok. 1 min", then the latest
  attempt, "Ostatnia próba: 75%"). When the video completes the lesson during
  the view, the sticky bar also offers "Sprawdź się · 4 pytania · ok. 1 min"
  with "Pomiń" above Prev / Next; a revisit or a text lesson starts from the
  card. The check never blocks: "Ukończ i przejdź dalej" works as before.
  The check's code loads on first open (a separate chunk).
- One question per screen with a progress bar and "2 z 4". "Sprawdź" grades the
  answer on the server (`getAnswerFeedback`, `GetAnswerFeedback`; nothing is
  stored), a verdict sheet shows "Dobrze!" or "Nie tym razem", the correct
  answer and the seller's "Dlaczego:" line. Every verdict icon has a text
  alternative ("dobrze" / "źle"). The summary ("3 z 4 dobrze") stores the
  attempt with one `submitTest`, and offers the next item and "Powtórz
  sprawdzian" (unlimited attempts; the card shows the latest one).
- A question kind the check does not show (a to-do list, or a kind added
  later) is skipped: no screen and no answer sent for it. The card, the
  progress and the summary count only the questions shown. The stored percent
  ("Wynik: 33%" on the summary, "Ostatnia próba" on the card) is the server's
  and counts a skipped question as 0, so "1 z 2 dobrze" can be 33%.
- Full test results show the seller's "Dlaczego:" line under a question when
  `QuestionResult.explanation` is set.
- `CourseDataSource.getAnswerFeedback` is optional: a custom data source
  without it (an older creator preview) shows no checks. New types
  `LessonCheck` and `AnswerFeedback`; `QuestionResult.explanation`.
- Thin accents (selected answers, the check's progress bar) use a brand-safe
  line colour: a brand under 3:1 against the light or dark surface falls back
  to the text colour there (`--course-accent-line`, `--course-accent-dark-line`).
- Question counts use Polish plural forms (1 pytanie, 2-4 pytania, 5 pytań).
  New optional texts `check*`, overridable through `texts`.

## 1.46.0

- **A shop that takes no payments yet sends the buyer to its "payments soon"
  page.** When the cart's `/buy` (the drawer's "next step" or
  `window.cart.buyProduct`) fails with `no-payment-gateway` and the backend
  names the shop's page in `comingSoonUrl`, the cart opens that page (where the
  buyer can leave an e-mail) instead of showing the error. The cart keeps its
  products, no pending order is remembered, and `/buy` is not called again.
- The address is followed only when it is this shop's
  `/payment/unavailable/<projectID>?reason=soon` page (optionally with
  `&product=<the first item>`) on the configured host or on
  `https://bitsnap.pl`. Any other address is dropped and the error shows as
  before. Other errors and older backends work as before.
- `createPaymentURL` returns the checked address as `data.comingSoonUrl`
  (`BuyErrorData`), so a custom cart can open it too. `createCheckout` does not.

## 1.44.0

- **New `GoogleReviews` component: a shop's Google reviews in their own,
  clearly attributed block.** Heading "Opinie z Google" / "Google reviews", the
  average from Google (one decimal) with stars and the count ("1 opinia w
  Google", "123 opinie w Google", "12 opinii w Google"), a "Zobacz w Google" link
  to the place on Google Maps (new tab, `rel="noopener noreferrer"`), and a grid
  of the newest reviews: author photo (or initial), name ("Anonim" for anonymous
  reviews), date, stars, the comment (long ones cut after six lines with "Pokaż
  więcej") and the owner's reply ("Odpowiedź właściciela", `showReplies`).
  Renders nothing when there is nothing to show or on an error. Exported from
  `bitsnap-react` and `bitsnap-react/catalog`, with `useGoogleReviews`,
  `fetchGoogleReviews`, `GoogleReviewsError`, `GOOGLE_REVIEWS_SLOT_NAMES` and the
  types. See [Google reviews](#google-reviews-googlereviews-since-1440).
- New stylesheet subpath `bitsnap-react/google-reviews.css` (also contained in
  `bitsnap-react/dist/index.css`).
- Needs a backend with `GET /api/integrations/{projectID}/public-commerce/google-reviews`.

## 1.43.0

- **New `ShopTestimonials` component: a shop's published reviews.** Header with
  the average rating (one decimal, locale notation), stars and the review count
  ("1 opinia", "3 opinie", "12 opinii"; "1 review", "2 reviews"), then a grid of
  cards (one column on phones): the bought product (image, name, "+N" for more
  products), the author ("Anonim" / "Anonymous" for anonymous reviews, never the
  real name), the date, stars (read as "5 z 5"), the "Zweryfikowany zakup" badge,
  the text with its line breaks, buyer photos in an accessible viewer, and the
  shop's reply. "Pokaż więcej" appends the next page. Exported from
  `bitsnap-react` and `bitsnap-react/catalog`, with `useShopTestimonials`,
  `fetchShopTestimonials`, `ShopTestimonialsError`, `SHOP_TESTIMONIALS_SLOT_NAMES`
  and the types. See [Shop reviews](#shop-reviews-shoptestimonials-since-1430).
- New stylesheet subpath `bitsnap-react/testimonials.css` (also contained in
  `bitsnap-react/dist/index.css`).
- Needs a backend with `GET /api/integrations/{projectID}/public-commerce/testimonials`.

## 1.41.0

- **Customer panel, "Konto": the buyer changes their own e-mail address.** On the
  all-shops panel (no `projectID`) the e-mail row gets a "Zmień" button. Step 1
  asks for the new address; step 2 takes the 6-digit code sent to it
  (`PublicApiService.UserPanelRequestEmailChange` / `UserPanelConfirmEmailChange`,
  needs a Bitsnap server that has them). On success this device stores the new
  session (`savePanelSession`) and the panel reloads with a confirmation; the old
  token is already revoked by the server, and single-shop panels ask for a new
  sign-in. A shop panel shows no form, only a link to the all-shops panel
  (the origin from `GET <host>/api/panel-origin`). The pending code step is kept
  under its own key (`bitsnap-login-pending:email-change:…`), never the login's.
- `FailureKind` gains `emailInUse`, `emailUnchanged`, `emailBlocked` and
  `signInAgain`, with PL/EN texts in `EmailCodeTexts`
  (`FailureMessage` values 28-30 and `UNAUTHORIZED` of the change calls).
  An expired code, or an address that turns out taken or blocked after the
  code, goes back to step 1 with the typed address kept.
- New panel texts `emailChange*` in `PanelTexts`.

## 1.40.0

- Catalog product links announce the end date of a timed sale alongside its discount,
  including when the shop customizes `saleBadgeDescription`.

## 1.39.0

- **`ProductList`: product badges.** `PublicListProduct` (and
  `BitsnapModels.PublicListProductSchema`) gains optional `badges`
  (`PublicListBadge[]`: `{ key, label, tone, kind }`, `label` already
  localised by the server, highest priority first, at most 2 per card). Older
  servers omit it. Unknown keys and kinds from a newer server pass through; an
  unknown `tone` becomes `neutral`; entries without a key or label are dropped.
- Cards with badges draw a stack over the top-left corner of the image (slot
  `badges`, items slot `badgeItem` with `data-key`, `data-tone`, `data-kind`).
  The "Niedostępny" / "Subskrypcja" chip joins the stack, and is left out when
  a `sold_out` or `coming_soon` badge already says why the product cannot be
  bought. The 3D chip stays top-right. **Cards without badges keep the 1.38.0
  markup**, including the `badge` slot classes, so `elements.badge` overrides
  keep working.
- New tone tokens `badge{Neutral,Info,New,Sale,Warning}{Background,Foreground}`
  (`--bitsnap-products-badge-<tone>-background|foreground`). `neutral` falls
  back to `badgeBackground` / `badgeForeground`; the other tones have light
  and dark defaults, kept in the stylesheet so the list root's inline
  variables do not change. Every pair reaches WCAG AA 4.5:1.

  | Tone      | Light (background / text) | Dark (background / text) |
  | --------- | ------------------------- | ------------------------ |
  | `info`    | `#e0f2fe` / `#075985`     | `#0c4a6e` / `#e0f2fe`    |
  | `new`     | `#dcfce7` / `#166534`     | `#14532d` / `#dcfce7`    |
  | `sale`    | `#b91c1c` / `#ffffff`     | `#f87171` / `#18181b`    |
  | `warning` | `#fef3c7` / `#92400e`     | `#78350f` / `#fef3c7`    |

- **Markup change on discounted cards:** every card with `compareAtPrice`
  (with or without badges) now shows the caption "Najniższa cena z 30 dni
  przed obniżką" / "Lowest price in the 30 days before the discount" under
  the price (slot `lowestPriceCaption`, text `lowestPriceCaption`). The struck
  price is that 30-day lowest price. Check your `elements` / CSS overrides of
  discounted cards. The price line (`price`) of a discounted card is now
  `flex flex-wrap items-baseline gap-x-2` and the struck price
  (`comparePrice`) lost `ml-2`, so on narrow cards the struck price wraps
  under the price, flush left, instead of overflowing. Screen readers hear
  the caption once, before the struck price ("Najniższa cena z 30 dni przed
  obniżką: 100 zł"); the visible caption is `aria-hidden`, and the default
  card no longer reads `originalPrice` (it stays for `renderItem`). Cards
  without a discount are byte-identical to 1.38.0.
- **Omnibus rule:** the `sale` badge ("-25%") is measured against the
  lowest price of the 30 days before the discount, so draw it only next to
  `compareAtPrice`. The list never draws `sale` on a card that does not show
  `compareAtPrice` (quote-only products, a payload without it), and
  `renderItem` gets `context.badges` with that rule already applied
  (`product.badges` is the raw list). Custom frontends must follow the same
  rule (Directive 2019/2161 art. 6a).
- Accessibility: the stack is `aria-hidden`; the card link names it with
  `aria-describedby` (each badge has an id; `sale` reads "Obniżka 25%",
  text `saleBadgeDescription`). Each fact is announced once: the price line
  reads "Najniższa cena z 30 dni przed obniżką: 100 zł", the description only
  the percent.

## 1.38.0

- **`ProductList` & `useCategories`: category icons and rich-text intros.**
  - `PublicCategory` (and `BitsnapModels.PublicCategorySchema`) gains
    `imageUrl` (https icon URL or `null`; any other scheme becomes `null`) and
    `descriptionHtml` (server-sanitised HTML or `null`). Both default to
    `null` when an older server omits them, so 1.37 answers still parse.
    `initialData` / `initialCategories` may leave them out
    (`PublicCategoryInit`).
  - Category chips show the category's icon (20 px, `object-fit: contain`,
    `alt=""`, lazy, `referrerpolicy="no-referrer"`) before the name. A chip
    without an image renders exactly the 1.37.0 markup; an icon that fails to
    load is removed. Size: token `categoryIconSize`
    (`--bitsnap-products-category-icon-size`, default `1.25rem`, capped at
    `1.75rem` so chips keep one height).
  - New prop `showCategoryDescription` (default `true`): when exactly one
    category is selected and it has `descriptionHtml`, the description shows
    above the grid as `.bitsnap-products__intro` (slot `categoryIntro`), with
    typography that inherits the list font. It is sanitised again in the
    browser by a small built-in allow-list (no new dependency) and rendered
    **only after mount**, never in server HTML: expect one layout shift on
    load. While the next category loads, the previous intro stays, so the
    layout moves once, together with the products.
  - **Behaviour change:** with a single `category` and no
    `showCategoryFilter` / `initialCategories`, the list now also requests
    `/public-commerce/categories` to find the description. Pass
    `showCategoryDescription={false}` to keep 1.37.0 requests.
  - New slots: `categoryIcon`, `categoryIntro`. New token: `categoryIconSize`.

## 1.37.0

- **`ProductList` & `useProducts`: product categories and sorting.**
  - New optional query props `category` (`string | readonly string[]`, up to 10
    slugs) and `sort` (`ProductSortKey`: `manual`, `newest`, `updated`,
    `name_asc`, `name_desc`, `price_asc`, `price_desc`, `bestselling`). When
    `sort` is omitted, a single category uses that category's default sort and
    otherwise the shop default applies. Changing `category` or `sort` resets
    to page 1.
  - New opt-in UI props on `ProductList` (off by default, so existing callers
    render and request identically to 1.36.0): `showCategoryFilter`, `showSort`,
    `initialCategories`, `onCategoryChange`, `onSortChange`. Category chips use
    `role="group"` + `aria-pressed` buttons, scroll horizontally on narrow
    phones and wrap on wider screens, and stay hidden when the shop has no
    visible categories.
  - New exports from both `bitsnap-react` and `bitsnap-react/catalog`:
    `useCategories`, `fetchCategories`, `PRODUCT_SORT_KEYS`, `ProductListError`,
    and types `ProductSortKey`, `PublicCategory`, `PublicCategoryList`,
    `PublicCategoryRef`, `CategoriesQuery`, `UseCategoriesOptions`,
    `UseCategoriesResult`, `ProductListQuery`.
  - `BitsnapModels.PublicListProductSchema` and `ItemSchema` accept optional
    `categories`; `fetchProductList` sanitizes `categories` defensively.
  - New slots (`PRODUCT_LIST_SLOT_NAMES`): `toolbar`, `categories`,
    `categoryChip`, `sort`, `sortLabel`, `sortSelect`. New texts
    (`ProductListTexts`, Polish and English defaults): `categoriesLabel`,
    `allCategories`, `sortLabel`, `sortDefault`, `sortManual`, `sortNewest`,
    `sortUpdated`, `sortNameAsc`, `sortNameDesc`, `sortPriceAsc`,
    `sortPriceDesc`, `sortBestselling`. See
    [Categories and sorting](#categories-and-sorting-since-1370).

## 1.34.0

`PanelLogin` tells the server which shop it signs the customer in to: it sends
the shop's project id (`projectID` of the panel) with the code request and with
the code, so the buyer token is scoped to that shop. The all-shops panel
(`bitsnap.pl/panel`, no project) sends none, as before. A code that belongs to
another shop, or a shop that refuses the sign-in, now shows a clear message
(new text `wrongShop`, Polish and English, overridable through `texts`: "Ten
kod logowania jest do innego sklepu. Poproś o nowy kod na tej stronie.") and
offers a new code, instead of the generic one. A shop that refuses the code
request itself shows another new text, `sendRefused` ("Logowanie na tej
stronie jest teraz niedostępne. Skontaktuj się ze sklepem."), and no new-code
button, since asking again would fail the same way. The shared texts of the other
e-mail-code logins (`BitsnapReturns`, notifications) gain the same key. No
change is needed in a shop's code.

The panel login's security check (Cloudflare Turnstile) is now framed from the
panel origin the server reports at `GET <host>/api/panel-origin` (for example
`https://konto.bitsnap.pl`, a host that never runs a seller's code), so the
server can tell which shop's page asked for the code. The widget's message is
accepted from exactly that origin and no other. While the server reports none
(or the request fails), the check is framed from the API host, as in 1.32; a
failed request is not remembered, so the next login attempt asks again. No
change is needed in a shop's code.

## 1.32.0

The cart opens at once, is smaller, has a new look and can open as a dialog.
1.30 and 1.31 were never published, so coming from 1.29 everything below is
new. Most shops need no change; read **Upgrading from 1.29** first.

### Upgrading from 1.29

- **Your CSS and `appearance.elements` classes.** The cart's stylesheet is no
  longer in a CSS cascade layer. Its root firewall (`all: initial`), its local
  reset and its `.bsc-*` rules (at most (0,2,0): hover, focus and other states
  sit in `:where()`) beat a layered class on every property they set, so a
  Tailwind v4 utility in `appearance.elements.*.className` (`bg-black`) no
  longer changes it, and an unlayered single class ties or loses. Use, in this
  order: a token or `--bitsnap-checkout-*` variable, `appearance.elements.<slot>.style`,
  a selector of at least (0,2,0) such as
  `[data-bitsnap-checkout] [data-bitsnap-checkout-slot="checkoutButton"].your-class`,
  or Tailwind's important modifier (`bg-black!` in v4). In return your page's
  generic CSS (`button { background: transparent }`, `.w-full`,
  `a:hover { color: red }`) no longer breaks the cart. See
  [Overriding the checkout's own styles](#overriding-the-checkouts-own-styles).
- **Theme selector.** The cart root carries `data-bitsnap-checkout-theme="dark"`
  (or `"light"`) instead of a bare `dark`/`light` class, and no longer the
  `bitsnap-react` class (the cart button keeps it). CSS that keys on
  `.dark [data-bitsnap-checkout…]` or `[data-bitsnap-checkout="root"].dark`
  must use `[data-bitsnap-checkout-theme="dark"]`. The cart also stops writing
  shadcn variables (`--background`, `--ring`, ...) on its root: a site's
  `.dark { ... }` rule or class-based `dark:` variant no longer reaches it.
  Your own shadcn utility classes passed in `appearance.elements`
  (`bg-background`, `rounded-lg`, `ring-ring`) now read your site's values, not
  the cart's tokens.
- **`fontSize`** now scales every text size of the cart (before, most sizes
  were fixed). Check a cart that passes it.
- **Slots.** The country picker is a native `<select>` without flags or search
  (style it with `countryTrigger`); `countrySearch`, `countryOption` and
  `countryDropdown` are accepted and do nothing. `quantityButton` and
  `removeButton` lose the shadcn button look. `checkoutButton` no longer styles
  "Try again" (new slot `retryButton`). `deliveryText` is accepted and renders
  nothing (1.29 showed a delivery line there).
- **Scroll region.** The lines and options now scroll inside the new `lines`
  slot; in 1.29 `productList` itself scrolled with a max height. A max height
  or `overflow` on `productList` now nests a second scroller: move it to `lines`.
- **New slots:** `lines`, `options`, `footer`, `productVariant`,
  `productUnitPrice`, `emptyAction`, `continueShopping`.
- **New requests (Content Security Policy).** With items in the cart the SDK
  asks bitsnap.pl (or your `host`) for their products and the shop's countries
  after the page loads, and payment logos load from the same origin: allow it
  in `connect-src` and `img-src`. `prefetch={false}` turns the prefetch off.
- **Drawer width:** full screen below 640 px and on screens at most 500 px
  high, 380 px from 640 px, 420 px from 1200 px (before: 350 px from 768 px,
  420 px from 1280 px). Tablets from 640 to 767 px get a side panel.

### Faster and smaller

- **The cart shows its lines at once**, also after a reload or offline. The
  browser keeps a small copy of the cart's product names, images and prices
  (`localStorage` key `bitsnap-cart-view`, at most 48 KB, 30 days) and checks
  it with Bitsnap in the background. `+` and remove change the line and the
  total at once, without waiting for the network. The copy never sets what is
  charged: the server checks every price at checkout.
- **Changed prices.** When a price changed after the buyer saw it, the line
  says "Cena się zmieniła: była X, jest Y" (`priceUpdated`) and the buyer
  continues with a second click, instead of the old "Refresh the page".
  Wallet buttons wait, with "Aktualizujemy koszyk…" (`walletsUpdating`), until
  the new price was on screen.
- **The cart loads before it opens**: see [Performance](#performance) and
  `Bitsnap.warmUp()`.
- **Smaller.** `import { BitsnapCheckout } from "bitsnap-react"` ships about
  175 KB gzip of JavaScript for the cart (403 KB in 1.29): `hls.js` and
  `dompurify` load on first use (a video or audio stream starts a moment later
  the first time), and `zod` is gone from the cart (a bad `buyProduct`
  argument or `ADD_TO_CART` payload is still ignored with a `console.warn`,
  now an `InvalidInputError` instead of a `ZodError`; `LinkRequest` is a plain
  type; `bitsnap-react/models` keeps `zod`).
- **New: `bitsnap-react/cart`**, the cart without the rest of the SDK: about
  118 KB gzip, with its own `bitsnap-react/cart/cart.css`. See
  [Import only the cart](#import-only-the-cart).

### New look and options

- **Layout.** Title "Koszyk (n)", 72 px thumbnails (a placeholder tile when a
  product has no image), a pill quantity stepper and a trash icon, express
  buttons first and "lub" under them, then country and payment method cards,
  a total bigger than its label and the button "Przejdź do kasy" / "Go to
  checkout". The empty cart has "Wróć do zakupów". Focus lands on the panel
  when it opens. The cart takes your page's font at 16 px and no longer
  inherits its text-align, letter-spacing, line-height or colour.
- **`presentation="dialog"`**: a centred dialog, a bottom sheet on phones
  (also in landscape). See [Cart presentation](#cart-presentation).
- **The cart follows your site's look.** Every colour, radius, shadow and text
  size is a token, and token values may be `var(--your-variable)`, so the cart
  follows your design-system variables and your own dark-mode switch. New
  tokens `sale`, `panelWidth`, `panelMaxHeight`, `motionDuration`,
  `controlBorder`, `skeleton`, `colorScheme`, `panelRadius`, `controlRadius`,
  `buttonRadius`, `buttonFontSize`, `panelShadow` and `paymentLogoHeight`. See
  [Follow your site's theme](#follow-your-sites-theme) and [Tokens](#tokens).
- **Payment logos.** When Bitsnap sends logos with the payment-method choice,
  each card shows them under its description. The server picks them; new
  slots `paymentMethodLogos`, `paymentMethodLogo`. See
  [Paying online, by transfer / BLIK to a phone or on delivery](#paying-online-by-transfer--blik-to-a-phone-or-on-delivery).
- **Readable sale line.** The struck price and the Omnibus line use
  `mutedForeground`, the sale price the new `sale` token (at least 4.5:1 in
  both themes; before as low as 2.29:1). A light look built from tokens
  without `theme: "light"` should also set `mutedForeground` and `sale`, and
  gets a light `color-scheme` from its `background`.
- **Express buttons.** Apple Pay, Google Pay and Revolut Pay are 48 px high,
  with dark artwork on a light panel and light on a dark one (from a hex
  `background`, else `colorScheme: "light"`/`"dark"`, else the theme). On any
  other background (`var()`, `rgb()`, a colour name) Apple Pay and Revolut Pay
  take their outlined artwork, which reads on both. Apple Pay and Google Pay are hidden while the cart has
  a pay-what-you-want line.
- **The consent banner (`bitsnap-react/consent`) hides while the cart is
  open** and comes back when it closes; `<html>` carries
  `data-bitsnap-cart-open` meanwhile.
- **Locale.** Prices follow the cart's `locale`, not the browser language (a
  Polish shop in an English browser shows "99,80 zł"), and so do country names.
- **Smaller changes.** The cart button gets a new default look unless you pass
  `className`. An unavailable line can only be removed and is not counted in
  the title. Animations follow `motionDuration` (`"0ms"` turns them off) and
  `prefers-reduced-motion`.

## 1.29.3

Feature release numbered as a patch (`1.30`–`1.32` are reserved for another branch).

- **Global customer panel (`projectID === ""`) sessions, all-shops orders and shop pills.**
  - **Per-scope sessions:** `session-storage` maps an empty or missing `projectID` to the `"*"` scope (`bitsnap-panel-session:<host>:*`) while keeping real project ID keys byte-identical. Sessions are per scope: a buyer logged in at bare `bitsnap.pl/panel` is not logged in at `/panel/<name>`, and the reverse.
  - **All-shops Orders & Library filtering:** On the global panel, Orders lists purchases across every shop with each shop's avatar and name (card layout below `lg`, flexible column from `lg`, hidden while filtered to a single shop), and both Orders and Library render horizontal shop filter pills (`role="group"` + `aria-pressed`, hidden when fewer than 2 shops exist) backed by a shared `shop` URL param using `replaceState`. Older servers without `shops[]` or `OrderSummary.project_id` are tolerated gracefully (no pills, no shop marks).
  - **Per-order shop scope & global routing:** Opening an order from the global list passes `orderProject` in the URL and forwards it as `orderProjectID` only to `GetPublicOrderDetails` and `GetOrderHistory` (session storage and analytics keep the panel's own `projectID`). On the global panel, Returns is hidden in navigation and `?state=returns` / `return-details` map to `products`.
  - **Scoped products RPC:** Both `PanelProductGrid` and `usePanelChat` send `projectId` on `UserPanelGetProducts` with identical query keys while keeping client-side `productsOfShop` filtering as a fallback.

## 1.29.0

- **Panel ticket as a tall stub.** The ticket card is one centred column
  (at most 360 px): the event date (`event_start_date`, shown in the panel's
  locale and the `Europe/Warsaw` zone) above a perforation line with side
  notches, the shop's brand-tile QR (640×720) on the white tile, the entry
  hint, wallet buttons, and "Zapisz bilet" / "Save ticket", which now saves
  the tall stub PNG (`ticket_stub_url`, or `ticketUrl` with `layout=stub`
  from an older server, `https:` only). The product name is no longer
  repeated on the card (the page title above shows it) and the "Twój bilet"
  label is gone. The stub is cached for offline use like the QR, and logout
  clears it too. A stub that finishes loading after the buyer opened another
  ticket stays with its own ticket, the event date follows the panel
  language (Polish unless `en*`), and the saved file's extension matches the
  cached image type.
- The generated public API types (`public_api_pb.ts`) were synced with
  instapay, so they also carry unrelated additive messages.

## 1.28.0

- **`ProductList`: quote-only products.** Bitsnap sends `quoteOnly: true` for
  products priced by a quote (3D prints, services with a quote). Their card
  shows "Wyceń" / "Get a quote" (new text `quote`, price slot
  `data-kind="quote"`) instead of a price of 0, with no struck-through price.
  A service with an automatic price also has `quoteShowsPrice: true`: its card
  shows `price`, with "od" / "from" when `priceFrom`. A quote-only product is
  never added to the cart from the list (its card links to the product page,
  and `renderItem`'s `addToCart` rejects); `renderItem` gets a new `quote`
  flag. Both fields are optional: older backends and other products render as
  before.

## 1.27.0

- **Customer panel redesign (option A for every screen).** Audiobook: compact
  player with a brand-coloured play button, 10 s skips, speed and sleep-timer
  chips, a tick only on completed chapters, load and stream errors with a
  retry that keeps the position. Files: "Twoje pliki" list with format badges
  and one download button. Ticket: the panel now calls
  `UserPanelGetTicketDetails` and shows the QR code on a white tile with
  "Zapisz kod QR" and wallet buttons (only for `https:` links). Order history:
  month groups, "Pokaż więcej", an order number (`#c_XXXX`), old orders without
  an id are no longer clickable (they opened a blank screen). Order detail:
  receipt layout, address and phone behind "Pokaż dane", read-only comments
  (the comment form never worked and is removed), e-mail check whenever data
  is masked. Returns: themed, real tabs, "Jak to działa" and a clear empty
  state.
- **Dark mode and seller colour across the panel.** The panel follows a
  `.dark` class on any ancestor (pure CSS, no flash on SSR) and maps the
  seller's `brand`/`brandDark` to every button, card and focus ring, with a
  contrast guard for pale colours. New optional `colorScheme` prop on `Panel`,
  `PanelLogin` and `PublicOrderPage`: `"inherit"` (default, today's
  behaviour) or `"system"`. Checkout, products, notifications and the
  standalone `BitsnapReturns` look the same as before.
- `PublicOrderPage`: `orderID` is optional; new optional `variant`
  (`"standalone"` default, `"panel"`) and `colorScheme`. The order id is never
  sent to analytics or the page title.
- **Security:** product descriptions on library cards no longer go through
  `innerHTML` (seller text could inject markup). Only `https:` URLs become
  links; plain `http://` URLs are no longer clickable. Rich descriptions on
  product pages are sanitised.
- Fixes: raw Lexical HTML in descriptions, the empty grey bar under files and
  tickets, the white returns box on dark sites, dark-on-dark ticket titles,
  order detail overflowing at phone width.

## 1.26.0

- **Panel: the shop's notification settings.** "Konto" (`PanelProfile`) now
  has a notification settings section ("Powiadomienia"), and the
  `state=notifications` screen shows the same: the channels the shop offers
  (e-mail, SMS, phone) as switches, saved through `UpdateNotificationSettings`
  with the panel session. A channel the shop does not offer is not shown, and
  a save keeps its stored value. When the customer's address has a confirmed newsletter
  subscription in the shop, a "Newsletter sklepu" / "Shop newsletter" switch
  shows too: switching it off unsubscribes; once withdrawn it stays off and
  links to the shop's site, because signing up again needs the shop's
  confirmation e-mail. Switching e-mail off also unsubscribes from the
  newsletter (the server's rule). Without a confirmed subscription, or with an
  older Bitsnap server, the newsletter switch is not shown; when the shop has
  no notification settings, the section is not shown.
- `public/v1/public_api` regenerated: `newsletterSubscribed` on
  `UpdateNotificationSettingsRequest` and `newsletterSubscribed` /
  `newsletterSignupUrl` on `GetNotificationSettingsDetailsResponse` (plus the
  server's newer messages). No breaking changes.
- The notifications component's "manage my data" box (after its e-mail-code
  login) failed to save and to unsubscribe; that was fixed on the Bitsnap
  server, so it works in this and earlier versions alike.
- **Notifications component: only an e-mail-code login switches things on.**
  The Bitsnap server now marks the token of the e-mail-code login
  (`VerifyUserEmail`) as verified. The token that the sign-up form
  (`CreateNotificationUser`, no code) hands back is not: with it, "manage my
  data" and the group settings can switch channels off, leave groups and
  unsubscribe, but a switch turned on does not stick. The sign-up itself still
  joins the groups ticked in the form. Tokens saved before this server change
  count as unverified, so a customer who wants to switch something on logs in
  with the e-mail code again. This is server behaviour; it applies to every
  package version.
- The panel's switches no longer jump back when the read after one save
  arrives while the next save is running, and show the saved state from their
  first frame.

## 1.25.0

- **`ProductList`: review rating on cards.** New opt-in prop `showRating`
  (default `false`; also on `useProducts`). The list then asks for
  `?rating=1` and cards of products with reviews show "★ 4,8 (12)" with one
  accessible label. See [Rating on cards](#rating-on-cards-showrating-since-1250).
- **`BitsnapModels.PublicListProductSchema`** accepts an optional
  `rating: { average, count }` (average 0-5, count an integer ≥ 1;
  `PublicListProductRatingSchema`). 1.24.0 stripped it. A malformed rating is
  dropped (`rating` is `undefined`); the item and the rest of the list still
  parse. `PublicListProductRatingSchema` itself stays strict.
- New token `ratingStar`, slots `rating`, `ratingStar`, `ratingCount`, texts
  `ratingLabel` and `reviewsOne/Few/Many/Other`. Without `showRating` the list
  renders exactly as in 1.24.0.
- **Type change:** `ProductListTexts` gained 5 required keys (`ratingLabel`,
  `reviewsOne`, `reviewsFew`, `reviewsMany`, `reviewsOther`) and
  `ProductListSlotName` gained `rating`, `ratingStar`, `ratingCount`. Code that
  builds a complete (non-`Partial`) `ProductListTexts` object or a `Record`
  over the slot names must add them; `Partial<ProductListTexts>` for `texts`
  and partial `elements` are unaffected.

## 1.18.0

Customer panel changes after 1.17.0 (`BitsnapPanel` / `PanelPage`, course,
audiobook player, `ProductList`).

- **Panel navigation.** A bottom bar on phones and a sidebar from `md` up:
  Biblioteka, Zamówienia, Zwroty, Konto. The sidebar shows the shop logo and
  name, the customer's e-mail and "Wyloguj się". New **Konto** screen
  (e-mail, language, logout). Orders show amounts in the customer's locale and
  a retry button when loading fails.
- **Library.** Product cards with a type badge (Audio, Kurs, Pliki, Bilet) and
  one action ("Słuchaj", "Otwórz kurs", "Pobierz pliki", "Pokaż bilet").
  Product details show real file names, a ticket card and Google Play next to
  the App Store link. A product in the URL can be an id or the old protobuf
  JSON value.
- **`ProductList` on phones: two columns.** New appearance token
  `gridMinWidth` (default `9rem`); set `appearance.tokens.gridMinWidth: "100%"`
  to keep one column.
- **Course.** On phones: tabs (Opis, Pliki, Pytania), a sticky bar with
  previous / mark as completed / next above the panel navigation, an up-next
  card and a contents toggle (also for tests and locked items). Collapsible
  outline sections. On desktop, previous / completed / next are one row.
- **Audiobook player.** No autoplay on open. HLS errors are recovered (an
  expired chapter URL is fetched again once, also on Safari's native HLS) and
  shown with a retry button. Previous / next chapter, ±10 s, speed
  (remembered per device), sleep timer and time left. Lock-screen controls
  seek by 10 s. Styles are scoped to `.bitsnap-react`, dark mode supported.
  New optional `AudioPlayer` props: `author`, `locale`, `onError`,
  `onExpiredUrl`, `onFinished`, `coverShownBeside`; ref methods
  `selectChapter`, `retry`, `getError`.

## 1.17.0

Changes after 1.16.0, in the e-mail + 6-digit-code logins of `PanelLogin`,
`BitsnapReturns` and the notifications login dialog.

- **Shop logo on every login step.** The logo from the shop settings (light
  and dark variant) shows above the form, as does Bitsnap's logo when the shop
  has none. The height is reserved while it loads, so the form does not jump.
  A variant that does not load is replaced by the other one; Bitsnap's logo
  shows only when none loads. The image's alt text is the shop name, else
  "Logo sklepu" / "Shop logo" by locale.
- **`PanelLogin`: the logo moved** from the page header (alt "Company Logo",
  `theme.logoURL` / `theme.logoDarkURL`) into the login card, above the title.
  The theme logos are still used, per variant: `logoUrl` replaces only the
  light theme logo and `logoDarkUrl` only the dark one.
  The card is top-aligned instead of vertically centred.
- **New props.** `PanelLogin` and `BitsnapReturns`: `showLogo` (default
  `true`), `logoUrl` (light background), `logoDarkUrl` (dark background).
  Notifications: `showLoginLogo` (default `true`; `projectLogo`,
  `projectLogoDark` and `projectName` are used first). The notifications
  component reads the shop logo when it mounts, so the dialog has it on open.
- **`BitsnapReturns`:** the logo sits above the step indicator.
- **New login flow states.** E-mail step and code step, with a code restored
  after a reload (`sessionStorage`, 10 minutes); "I already have a code" asks
  for the e-mail first; a throttled resend is reported as "already sent" (not
  as a new code); countdown from the server's `retryIn`; rate limit, expired
  code, too many attempts, e-mail not found, delivery failed or unavailable and
  network errors each have their own message; one live region announces
  "step 1 of 2" / "step 2 of 2".
- **Returns texts: new optional keys** `resendSent`, `codeSpamHint`,
  `codeValidity`, `codeIncomplete` and `errorNetwork`. They are optional in
  `ReturnsTexts`, so code that builds a complete texts object still compiles.
- **Notifications login: new text keys** `loginVerifyButton`,
  `loginResendInText`, `loginResentMessage`, `loginExpiredError`,
  `loginTooManyAttemptsError`, `loginRateLimitedError`, `loginNetworkError`,
  `loginSpamHint`, `loginValidityHint`, `loginVerifyingButton`,
  `loginStepEmailHint`, `loginStepCodeHint`, `loginAlreadySentMessage`,
  `loginEmailNotFoundError`, `loginDeliveryUnavailableError`,
  `loginResendNewCodeButton`, `loginNoCodeButton` and
  `loginCodeIncompleteError`; all optional.
- The server must provide `GetLoginBranding` (public API) for the shop logo;
  without it the logos given as props, or Bitsnap's, are used.

## Capabilities

### Cart Management:

- Allows adding products to cart
- Manages cart state (show/hide)
- Handles cart items quantity updates
- Provides cart total calculations
- Supports removing items from cart

### Checkout Flow:

- Handles checkout process
- Supports different payment gateways
- Manages shipping/billing addresses
- Handles coupon codes
- Supports different delivery methods

### Product Management:

- Fetches product details from Bitsnap
- Handles product variants
- Manages product inventory/stock
- Supports product metadata

### Features:

- Supports multiple currencies
- Internationalization support
- Webhook handling
- Error handling
- Loading states
- Responsive design
- Protocol buffer integration

### Integration:

- Can be integrated into existing websites
- Configurable project ID
- Customizable host URL
- Supports test/production environments

## Performance

The cart loads its data before the buyer opens it, so it shows the items at
once.

- With items in the cart, `<BitsnapCheckout>` asks for the products of the
  cart lines (`GET /products`) and the shop's countries (`GET /countries`) at
  the first idle moment after the page loads.
- When the pointer or the focus reaches the cart button, it also asks for the
  payment options (`POST /payment-methods`).
- After "add to cart" from `ProductList`, it does the same, so the new item is
  ready before the cart opens.
- An answer that is still fresh, or a request that is still running, is never
  asked for again.
- With an empty cart nothing is sent. Nothing is sent on the server.
- The cart's product ids go to Bitsnap (or your custom `host`) even if the
  buyer never opens the cart. No cookies and no personal data go with them.
- It only fills a cache. The price is still checked at checkout, and no cart
  analytics event is sent.

Turn it off for one cart with `prefetch={false}`:

```tsx
<BitsnapCheckout projectID="..." prefetch={false} />
```

The cart then loads when it opens, as before.

If your page opens the cart from its own button, call `Bitsnap.warmUp()` when
the pointer or the focus reaches that button:

```tsx
import { Bitsnap } from "bitsnap-react";

<button
  onPointerEnter={() => Bitsnap.warmUp()}
  onFocus={() => Bitsnap.warmUp()}
  onClick={() => Bitsnap.showCart()}
>
  Cart
</button>;
```

`Bitsnap.warmUp()` needs a mounted `<BitsnapCheckout>`. It does nothing on the
server or with an empty cart. `prefetch={false}` does not stop it: you call it
on purpose.

## Checkout appearance

`BitsnapCheckout` accepts an optional `appearance` prop. Omitting it - or passing
`{}` - keeps the current presentation exactly as it is, so existing integrations
do not have to change.

### Import the stylesheet

```tsx
import "bitsnap-react/dist/index.css";
```

The stylesheet ships ready to use. Do not run it through a PostCSS prefixer or
compile the library's Tailwind source again: the rules are already scoped.

### Import only the cart

If a page only needs the cart, import it from `bitsnap-react/cart` and use the
cart's own stylesheet:

```tsx
import { Bitsnap, BitsnapCheckout, setProjectID } from "bitsnap-react/cart";
import "bitsnap-react/cart/cart.css";
```

It exports, among others, `BitsnapCheckout` (and its props and appearance types), `Bitsnap`,
`setProjectID`, `setLocale`, `getLocale`, `setCustomHost`, `createCheckout`,
`createPaymentURL`, `getPaymentMethodChoice`, `LinkRequest`, `BuyErrorData`,
`ITEM_IDS_NOT_FOUND`, `CHECKOUT_SLOT_NAMES` and the express buttons the cart contains (`ApplePayButton`,
`GooglePayButton`, `InPostPayButton`, `RevolutPayButton`). Everything is the same
code as in `bitsnap-react`, so a page can mix both imports and still has one
cart: one store, one `setProjectID`.

- **Size.** In an ESM bundler (Next.js, Astro, Vite) `bitsnap-react/cart` adds
  about 118 KB gzip of JavaScript, against about 175 KB for
  `import { BitsnapCheckout } from "bitsnap-react"`. The saving is the panel,
  returns, course, consent and chat code the main entry carries. A CommonJS
  `require("bitsnap-react/cart")` loads the shared CommonJS chunks the cart needs
  and shares its state with `require("bitsnap-react")`.
- **Stylesheet.** `bitsnap-react/cart/cart.css` (also served as
  `bitsnap-react/dist/cart.css`) holds every rule the cart uses, about 4.5 KB gzip. It
  is already part of `bitsnap-react/dist/index.css`: import one of them (both
  together only repeat the rules). `cart.css` does not include the product list, returns or panel styles.
- **Product list.** `ProductList` is in `bitsnap-react/catalog`; its "Add to cart"
  button opens the cart through the same shared state when both are on a page.

### Brand colors, font and radius

```tsx
import { BitsnapCheckout } from "bitsnap-react";

function MyComponent() {
  return (
    <BitsnapCheckout
      projectID="your-project-id"
      appearance={{
        tokens: {
          fontFamily: '"Inter", sans-serif',
          background: "#ffffff",
          foreground: "#202020",
          buttonBackground: "#635bff",
          buttonForeground: "#ffffff",
          radius: "12px",
        },
      }}
    />
  );
}
```

Fonts are not loaded by the library - load the font file in your application, the
checkout only applies the family you pass.

### Cart presentation

```tsx
<BitsnapCheckout projectID="your-project-id" />                        // right drawer (default)
<BitsnapCheckout projectID="your-project-id" presentation="dialog" />  // centred dialog
```

`presentation` accepts `"drawer"` (default) and `"dialog"`; any other value
renders the drawer. Both are the same accessible modal: focus moves to the panel
when it opens and back to the opener when it closes, Escape, the close button
and a click on the backdrop close it. Everything that opens the cart
(`Bitsnap.showCart()`, the trigger, add to cart) opens it in this presentation.

| Screen | `drawer` | `dialog` |
| --- | --- | --- |
| Compact: below 640 px wide, or at most 500 px high (phones, also in landscape) | Full screen | Bottom sheet, at most 92 % of the screen high (and `panelMaxHeight`) |
| 640–1199 px | Right panel, 380 px | Centred, `min(100vw - 32px, 480px)` wide, at most `min(100dvh - 48px, 704px)` high |
| From 1200 px | Right panel, 420 px | Same as above |

- The dialog is as tall as its content; with many lines the list scrolls and
  the total and the checkout button stay visible. It has a "Continue shopping"
  button under the checkout button (slot `continueShopping`).
- Size it with tokens: `panelWidth` (the drawer's width from 640 px, or the
  dialog's width) and `panelMaxHeight` (the dialog's height cap; the sheet also
  stays under it).
- The root, the backdrop and the panel carry
  `data-bitsnap-checkout-presentation="drawer|dialog"`, for your own CSS, for
  example `[data-bitsnap-checkout] [data-bitsnap-checkout-slot="panel"][data-bitsnap-checkout-presentation="dialog"]`.
- Safe areas: the footer keeps clear of the home indicator, the full-screen
  drawer's header of the status bar, and the compact panel of a landscape
  notch. Browsers report these insets only when your page has
  `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`;
  without `viewport-fit=cover` they are 0 and nothing is needed.
- A desktop window at most 500 px high also gets the compact layout.
- While a cart is open, `<html>` carries `data-bitsnap-cart-open` and the
  Bitsnap consent banner is hidden; it returns when the cart closes.

### Light theme

```tsx
<BitsnapCheckout projectID="your-project-id" appearance={{ theme: "light" }} />
```

`theme` accepts `"dark"` (the default presentation) and `"light"`. There is no
automatic system theme selection; to follow your site's own light and dark
mode, see the next section.

### Follow your site's theme

Every token accepts any CSS value, also `var(--your-variable)`. Point the
tokens at your site's own variables and the cart takes your colours, and when
your page switches dark mode (here a `dark` class on `<html>`), the cart
switches with it, with no JavaScript.

```css
/* your site */
:root {
  --site-bg: #ffffff; --site-surface: #f6f6f4; --site-fg: #1f2328; --site-muted: #5f6670;
  --site-border: #e3e3e0; --site-input: #8b8b85; --site-hover: #ececea;
  --site-brand: #0f766e; --site-brand-fg: #ffffff; --site-brand-hover: #115e59;
  --site-skeleton: #dcdcd8; --site-sale: #b42318; --site-error: #b42318;
  --site-radius: 6px; --site-scheme: light;
}
html.dark {
  --site-bg: #14171a; --site-surface: #1d2125; --site-fg: #e8eaed; --site-muted: #9aa3ad;
  --site-border: #2c3238; --site-input: #6b7580; --site-hover: #2a3036;
  --site-brand: #2dd4bf; --site-brand-fg: #042f2e; --site-brand-hover: #5eead4;
  --site-skeleton: #343a40; --site-sale: #f97066; --site-error: #f97066;
  --site-scheme: dark;
}
```

```tsx
<BitsnapCheckout
  projectID="your-project-id"
  appearance={{
    tokens: {
      background: "var(--site-bg)",
      surface: "var(--site-surface)",
      foreground: "var(--site-fg)",
      mutedForeground: "var(--site-muted)",
      border: "var(--site-border)",
      controlBorder: "var(--site-input)",
      hoverSurface: "var(--site-hover)",
      buttonBackground: "var(--site-brand)",
      buttonForeground: "var(--site-brand-fg)",
      buttonHoverBackground: "var(--site-brand-hover)",
      focusRing: "var(--site-brand)",
      skeleton: "var(--site-skeleton)",
      sale: "var(--site-sale)",
      error: "var(--site-error)",
      radius: "var(--site-radius)",
      colorScheme: "var(--site-scheme)",
    },
  }}
/>
```

- **Map these first:** `background`, `foreground`, `mutedForeground` and the
  three `button*` tokens set most of what a shopper sees. Then `controlBorder`,
  `skeleton`, `sale`, `error` and `colorScheme`: without them the cart keeps
  the default theme's values for the control outlines, the loading bars, the
  sale price, error messages, the scrollbars and the country list, which are
  the dark ones, wrong on a light page (the dark `sale` and `error` reach only
  2.77:1 and about 3.8:1 on white).
- Leave `theme` out: a theme only fills in the tokens you do not pass.
- Keep `mutedForeground` at 4.5:1 and `controlBorder` at 3:1 against
  `background` in both of your modes; the cart does not check your values.
- Only a value with a `;` is dropped. Anything else is written as you pass it;
  a `var()` your page does not define gives that token's default.
- Your font comes through already (the cart inherits it); `fontFamily` and
  `fontSize` change it. The cart renders into `<body>`, not where you mount
  `BitsnapCheckout`, so define your variables on `:root`, `html` or `body`.
- The same works without React props: set the cart's variables in your CSS,
  for example `[data-bitsnap-checkout] { --bitsnap-checkout-control-border: var(--site-input); }`.
  A token passed in `appearance` wins over it. Express buttons can't read a
  background set only in CSS: pass `colorScheme` (or `theme`) too.
- Try it: `example/checkout`, `?theme=host` (and `&dark=1`).

### Individual elements

Every part of the checkout is addressable through a stable slot. Slots accept a
`className` (merged after the built-in classes) and a `style` (merged after the
built-in styles):

```tsx
<BitsnapCheckout
  projectID="your-project-id"
  appearance={{
    elements: {
      title: { style: { fontFamily: '"Georgia", serif', fontSize: "28px" } },
      checkoutButton: { className: "store-checkout-button" },
      countryTrigger: { style: { borderRadius: "999px" } },
    },
  }}
/>
```

| Slot                 | Element                                     |
| -------------------- | ------------------------------------------- |
| `root`               | Theme boundary of the cart                  |
| `overlay`            | Backdrop behind the drawer or dialog        |
| `panel`              | The drawer or dialog panel                  |
| `header`             | Header row                                  |
| `title`              | "Koszyk (n)" heading                        |
| `closeButton`        | Close button                                |
| `lines`              | Scroll region: the lines and the options under them |
| `productList`        | List of lines                               |
| `product`            | Single line                                 |
| `productImage`       | Product image or its placeholder tile       |
| `productName`        | Product name (a link when the line has a product page) |
| `productVariant`     | Variant under the name                      |
| `productUnitPrice`   | "49,90 zł × 2" under the name               |
| `productPrice`       | Line total (struck regular price and sale price when on sale) |
| `quantityControl`    | Quantity stepper                            |
| `quantityInput`      | Quantity value input                        |
| `quantityButton`     | Quantity `-`/`+` buttons                    |
| `removeButton`       | Remove (trash) button                       |
| `options`            | Express buttons, divider, country, payment methods |
| `paymentButtons`     | Wrappers of the express buttons (Apple Pay, Google Pay, InPost Pay, Revolut Pay) |
| `countryLabel`       | "Choose country" label                      |
| `countryTrigger`     | Native country `<select>`                   |
| `paymentMethods`     | "How would you like to pay?" group (online, transfer / BLIK to a phone, cash on delivery) |
| `paymentMethodOption`| Single payment method card                   |
| `paymentMethodLogos` | Row of logos in a payment method card (only when the server sent logos for it) |
| `paymentMethodLogo`  | One logo in that row; `.bsc-method-logo-chip` when it sits on a white tile |
| `footer`             | Total, note and checkout button; always visible |
| `discounts`          | The buyer's discounts above the total (see below); only when the server sent them |
| `summary`            | Total row                                   |
| `totalLabel`         | "Total" label                               |
| `totalValue`         | Total amount (the products after discounts while `discounts` shows) |
| `summaryNote`        | What the delivery costs (see below), then "Discounts and taxes in the next step"; without a known delivery cost "Discounts, delivery and taxes in the next step". While `discounts` shows, the note does not name the discounts |
| `checkoutButton`     | "Go to checkout" button                     |
| `continueShopping`   | "Continue shopping" under the checkout button (dialog only) |
| `retryButton`        | "Try again" after a failed load             |
| `emptyState`         | Empty cart message                          |
| `emptyAction`        | "Continue shopping" in the empty cart       |
| `error`              | Checkout error message                      |
| `skeleton`           | Loading placeholder                         |
| `deliveryText`, `countryDropdown`, `countrySearch`, `countryOption` | Accepted, render nothing since 1.32.0 |

**The buyer's discounts.** When the buyer has a discount before checkout (a
customer discount, a club or the cart's coupon), the footer lists it in the
`discounts` slot as the Bitsnap checkout does: a customer discount never adds
to the club or the coupon, the better one applies and the other is struck
through, with a line that says why. Each line is an `li` with
`data-bitsnap-checkout-discount="applied" | "struck"` and
`data-bitsnap-checkout-discount-kind="customer" | "club" | "coupon"`; the
reason is `[data-bitsnap-checkout-notice="discount-struck-reason"]`. The total
then shows the products after discounts and `summaryNote` switches to
"Delivery and taxes in the next step". While the customer discount applies,
the express buttons are not shown (they would charge without it) and
`[data-bitsnap-checkout-notice="customer-discount-at-checkout"]` says the
discount applies at checkout. A buyer who is not signed in, in a shop with
customer discounts, sees `[data-bitsnap-checkout-notice="customer-discount-sign-in"]`
under the total. On any failure the footer stays as before.

#### Coupon links (since 1.62.0)

`https://your-shop.example/?coupon=CODE` works on every page with `<BitsnapCheckout>`; the seller copies such links in the
Bitsnap dashboard. The server decides what the code does to this cart (`GET .../coupons/public/check`), as it does when the
payment starts. A code that does not work never stops a purchase: the buyer pays the regular price.

While a code is in the cart, the total is labelled "Products" or "Products after the discount" (`products`,
`productsAfterDiscount`), and the total with the delivery stands under it, larger, when the price of the delivery is known
(`[data-bitsnap-checkout-part="total-with-delivery"]`; the smaller value has `data-bitsnap-checkout-secondary`). The server
adds it up, also for a code that lowers the delivery, and says what the cart costs without the code: when that is less, the
cart names both (`couponDearer`). Ways to deliver that cost different totals give the lowest one with "from" (`totalWithDeliveryFrom`),
and `couponCanBeDearer` when only some of them are cheaper without the code. A code that waits for its minimum says the least
amount to add (`couponMissing`), and that the order is then dearer with it when that is so (`couponDearerThen`, or
`couponCanBeDearerThen` when it depends on the delivery). Deliveries that look the same are not named
(`couponSomeDeliveries`). The code is
checked again when the buyer comes back to the tab, changes the cart, brings the code back, and at the moment it ends; no
saving is shown meanwhile. The block is `[data-bitsnap-checkout-part="coupon"]` with
`data-bitsnap-checkout-coupon="applied" | "waiting" | "refused" | "checking" | "unchecked" | "removed" | "listed"`; its
texts are the `coupon...` keys of `texts`.

- **Your site uses `?coupon=` for something else:** `<BitsnapCheckout couponLinks={false} />`. The cart then neither reads
  nor changes that parameter.
- **Your site sets a code itself** (`setCouponCodeIfPossible`): a link never replaces it, and it stays after a purchase. A
  code typed in the Apple Pay sheet is about that payment only. One that does not work for the cart is refused in the sheet,
  and the code of the cart stays.
- **Codes for chosen e-mails and club members** do not work with the express buttons, which learn the e-mail with the
  payment. `[data-bitsnap-checkout-notice="wallets-without-coupon"]` says so above them, with both prices when they are known
  (`couponWalletPrices`), else in general words (`couponNotInWallets`).
- **The express buttons show only when the cart knows what they charge.** A buyer signed in to the customer panel gets them
  after an answer about their own discounts, and not when it cannot be had or a discount of theirs applies. With a code
  they wait, inert, while it is checked. For anybody else nothing changes.
- **Apple Pay and Google Pay charge only the amount of their sheet.** When the price changed since, the backend charges
  nothing, and the text under the button says so (`walletPriceChanged`).
- **An Apple Pay sheet that cannot go on closes.** Every question and the payment have a time limit of 25 seconds. Then the
  text under the button says that the payment failed (`expressFailed`). A payment without an answer is looked up first
  (`walletChecking`), and only then the buyer reads what happened (`expressConfirmed`, `expressFailed` or, while it cannot be
  found out, `walletUnchecked` with a button to check again).
- **What became of a payment** is one block, `[data-bitsnap-checkout-part="purchase"]`, under the express buttons of the cart
  or under a button of your own. `data-bitsnap-checkout-purchase` names the state (for example `confirming`, `bank`,
  `unchecked`, `paid`); its buttons are in `[data-bitsnap-checkout-part="purchase-actions"]`, and the payments it is about,
  with their time, in `[data-bitsnap-checkout-part="purchase-payments"]`.
- **The Bitsnap API must know coupon links first.** Against an older API the cart cannot show what the code gives: it says
  that the code is checked at the payment.

**The delivery cost.** Since 1.56.0 the note under the total says what the
delivery of the cart costs before checkout: "Delivery from PLN 12.99, 2–3
business days", with how much is missing to the free delivery, "Free delivery",
or "Personal pickup only". The cart asks the backend once per cart content,
country and coupon, only when something in the cart is shipped, and nothing
waits for the answer. The cost is `[data-bitsnap-checkout-part="delivery"]` and
the missing amount `[data-bitsnap-checkout-part="free-delivery"]`, both in
`summaryNote`. Change the wording with the `delivery…` keys of `texts`
(`deliveryCost`, `deliveryFree`, `deliveryFreeMissing`, …). A shop that sets
`texts.extrasCalculatedNext` or `texts.shippingTaxesNext` keeps its own note
with no delivery cost; leave both out to show it. When the cost is not certain
(the shop does not deliver to the country, a price in another currency, any
failure) the note stays as before.

The same names are rendered as `data-bitsnap-checkout-slot` attributes, and the
checkout root carries `data-bitsnap-checkout`, so you can also target the slots
from your own CSS. Read "Overriding the checkout's own styles" below first: a
plain rule like `[data-bitsnap-checkout-slot="checkoutButton"] { … }` is not
strong enough on its own.

```css
/* A property the checkout does not set works with a single class. */
.store-checkout-button:hover {
  filter: brightness(1.1);
}

/* A property the checkout sets needs the SDK selector plus one class. */
[data-bitsnap-checkout] [data-bitsnap-checkout-slot="checkoutButton"].store-checkout-button {
  background-color: #635bff;
  color: #ffffff;
}
```

### Overriding the checkout's own styles

The cart's stylesheet (`cart.css`, also appended to `dist/index.css`) is not
in a CSS cascade layer, so a host page's generic CSS (a `.w-full` class, a
`button { background: transparent }` reset, `a:hover { color: red }`) does not
reach the cart. Since 1.32.0 three kinds of rules set the cart's look:

- **The root firewall**, `[data-bitsnap-checkout="root"] { all: initial }`,
  specificity (0,1,0). It resets every property of the root element, so it
  also applies to `appearance.elements.root.className`.
- **The local reset**, (0,1,0), on `a`, headings, `p`, lists, `hr`, `figure`,
  `button`, `input`, `select`, `label`, `fieldset`, `legend`, `img` and `svg`
  inside the cart (express buttons excepted): `margin`, `padding`, `font`,
  `letter-spacing`, `text-transform`, `background`, `border`, `color`,
  `text-decoration`, `list-style` and `box-shadow`.
- **The component rules**, (0,2,0) at most:
  `[data-bitsnap-checkout] .bsc-…` or
  `[data-bitsnap-checkout] [data-bitsnap-checkout-slot="…"]`. Hover, focus,
  disabled and selected states sit in `:where()` and are not more specific.

What that means for a class passed in `appearance.elements.<slot>.className`:

- **A layered class loses** to all three on every property they set, whatever
  its specificity. Tailwind v4 emits its utilities in a cascade layer, so
  `className: "bg-black"` no longer changes a property the cart sets.
- **An unlayered single class** (0,1,0) loses to the component rules and ties
  with the firewall and the reset: there, stylesheet order decides, and
  `dist/index.css` or `cart.css` loaded after your CSS wins.
- A class works on its own only for a property none of these rules set on that
  element (see the table below).

To change a property the checkout sets, use one of these:

1. **A token**, or the matching `--bitsnap-checkout-*` CSS variable set on
   `[data-bitsnap-checkout]` in your CSS (see [Tokens](#tokens)). The drawer
   width on wider screens follows `--bitsnap-checkout-panel-width`.
   A token passed in `appearance.tokens`, or a light-preset color under
   `theme: "light"`, is written as an inline style on the checkout root, so the
   same variable set in your CSS has no effect for it; change the token instead.
   `--bitsnap-checkout-panel-width` is set inline only when you pass the
   `panelWidth` token.
2. **Inline `style`** on the slot: `appearance.elements.<slot>.style`. Inline
   styles beat every stylesheet.
3. **A selector on the slot attribute of at least (0,2,0)**, unlayered. The
   SDK selector plus one class, as in the example above, is (0,3,0) and wins in
   every state wherever your CSS loads. Exactly (0,2,0)
   (`[data-bitsnap-checkout] [data-bitsnap-checkout-slot="…"]`) ties with the
   component rules and wins only when your stylesheet comes after the cart's.
   A bare `.my-class` or `[data-bitsnap-checkout-slot="…"]` (0,1,0) loses.
4. **Tailwind's important modifier**, if your site uses Tailwind:
   `className: "bg-black!"` (v4 puts the `!` at the end; `!bg-black` is v3
   syntax). Important declarations beat the cart's, layered or not.

The checkout sets these properties (besides the firewall on the root and the
reset on the elements listed above):

| Slot | Properties |
| ---- | ---------- |
| `root` | every property (`all: initial`), then `display`, `position`, `z-index`, `box-sizing`, `font-family`, `font-size`, `line-height`, `color`, `color-scheme`; `animation` and `transition` of the cart's elements when `motionDuration` is zero |
| `panel` | `position`, `top`, `right`, `bottom`, `z-index`, `width`, `max-width`, `height`, `display`, `grid-template-rows`, `overflow`, `background-color`, `color`, `border-left`, `outline`; `animation` and `pointer-events` per `data-state` (open, closed) |
| `overlay` | `position`, `inset`, `z-index`, `cursor`, `background-color`; `animation` and `pointer-events` per `data-state` |
| `header`, `title`, `closeButton` | layout, `padding`, `border-bottom`; the title's `font-size`, `font-weight`, `line-height`; the close button's size, `border-radius`, `color`, `cursor`, `background-color` on hover, `outline` on keyboard focus |
| `productList` | the list's `list-style`; the separator `background` between lines |
| `product` | grid layout, `padding`; `outline` and `border-radius` when the product is unavailable |
| `productImage` | `width`, `height`, `object-fit`, `border-radius`, `background-color`, `color` |
| `productName` | `font-size`, `font-weight`, `line-height`, line clamp; the link's `color` and `text-decoration` in every state, `outline` on keyboard focus |
| `productVariant`, `productUnitPrice` | `font-size`, `line-height`, `color` |
| `productPrice` | layout, `text-align`, `white-space`, `font-variant-numeric`; `color` of the struck regular price, the sale price and the Omnibus line (`[data-bitsnap-checkout-price="regular" \| "sale" \| "omnibus"]`) |
| `quantityControl`, `quantityInput`, `quantityButton`, `removeButton` | size, `border-radius`, `box-shadow` (the pill), `text-align`, `font-weight`, `color`, `cursor`; `background-color` on hover, `outline` on keyboard focus |
| `options`, `countryLabel`, `countryTrigger` | layout, `padding`; the label's `font-size`, `font-weight`, `color`; the select's size, `border`, `border-radius`, `background`, `color`, `appearance`, `outline` on keyboard focus, `opacity` when disabled |
| `paymentMethods`, `paymentMethodOption` | layout, `padding`, `border`, `border-radius`, `opacity`; `border-color` on hover; `border-color` and `box-shadow` when selected; `outline` on keyboard focus; the radio's `appearance`, size, `border`, `border-radius` |
| `paymentMethodLogos`, `paymentMethodLogo` | layout, `gap`, `margin-top`, `height`; hidden when empty; the chip tile's `padding`, `border-radius`, `background-color`, `box-shadow`; the image's `width`, `height`, `max-width`, `object-fit` |
| `paymentButtons` | `flex`, `min-width`; hidden when empty |
| `footer`, `summary`, `totalLabel`, `totalValue`, `summaryNote` | layout, `padding`, `border-top`, `background-color`; `font-size`, `font-weight`, `color`, `text-align` of the texts |
| `discounts` | layout, `gap`, `margin-bottom`; each line's `font-size`; `color` and `font-weight` of an applied amount; `color` of a struck line and its reason |
| `checkoutButton` | layout, `width`, `min-height`, `margin`, `padding`, `border-radius`, `background-color`, `color`, `font-size`, `font-weight`, `cursor`; `background-color` on hover, `outline` on keyboard focus, `opacity` and `cursor` when disabled or busy |
| `retryButton`, `emptyAction` | layout, `min-height`, `padding`, `border`, `border-radius`, `color`, `font-size`, `font-weight`; `background-color` on hover, `outline` on keyboard focus |
| `emptyState`, `error` | `font-size`, `line-height`, `color`, `text-align` |
| `skeleton` | layout, `opacity`, `animation` |

### Tokens

| Token                     | Applies to                                              |
| ------------------------- | ------------------------------------------------------- |
| `fontFamily`              | The whole checkout                                      |
| `fontSize`                | The whole checkout: every text size scales from it (default `16px`; 12 to 20 px, never below 11 px). Use a length: a keyword like `"large"` sets the base, but every step renders at the root size. Touch targets keep 44 px |
| `background`              | Panel, footer, country select                           |
| `surface`                 | Tile behind the product image (the placeholder when there is none) |
| `foreground`              | Text: titles, names, prices, total, icons, country select, selected payment method |
| `mutedForeground`         | Secondary text: item count, unit price, notes, the "or" divider, payment method descriptions, total label, struck regular price, Omnibus line |
| `border`                  | Panel edge, header and footer lines, separators between lines, the "or" divider |
| `buttonBackground`        | Checkout button                                         |
| `buttonForeground`        | Checkout button                                         |
| `buttonHoverBackground`   | Checkout button on hover                                |
| `hoverSurface`            | Hover of the close, quantity, "Continue shopping" and retry buttons |
| `focusRing`               | Focus rings of the shared controls                      |
| `controlBorder`           | Outline of the quantity stepper, country select, payment method cards and radios, notices, retry and empty-cart buttons (default `#737373`; `#8a8a8a` in the light theme; keep 3:1 on `background`) |
| `skeleton`                | Loading placeholders (default `#333333`; `#d4d4d8` in the light theme) |
| `colorScheme`             | `color-scheme` of the cart: scrollbars and the native country list (`"light"` / `"dark"`; default: from a hex `background`, else the theme). `--bitsnap-checkout-color-scheme` in your CSS also beats the guess |
| `error`                   | Error message, unavailable product outline              |
| `overlay`                 | Backdrop of the drawer and the dialog (default: 30 % black, 35 % in the light theme, 45 % behind the dialog) |
| `radius`                  | Radius of the rounded elements; the defaults of the three below follow it |
| `panelRadius`             | Corners of the dialog (default `radius` + 4 px) and the top corners of the bottom sheet (default `radius` + 8 px) |
| `controlRadius`           | Country select, payment method cards and the quantity stepper (default `radius`; the stepper is a pill) |
| `buttonRadius`            | Checkout, "Continue shopping", retry and empty-cart buttons (default `radius`; `"9999px"` for pills) |
| `buttonFontSize`          | Text of the checkout button (default `fontSize`) |
| `panelShadow`             | Shadow of the dialog and the bottom sheet (`"none"` removes it) |
| `sale`                    | Sale price of a discounted line (default `#f87171`; `#b91c1c` in the light theme) |
| `panelWidth`              | Drawer width from 640 px (default 380 px, 420 px from 1200 px), or the dialog's width (default 480 px, at most the screen minus 32 px); the compact layout stays full width |
| `panelMaxHeight`          | Height cap of the dialog (default `min(100dvh - 48px, 704px)`); the bottom sheet also stays under 92 % of the screen. The drawer ignores it |
| `motionDuration`          | Base duration of the cart's animations, read by the drawer's enter and exit (default `240ms`; at most `120ms`, fade only, under `prefers-reduced-motion`); `"0ms"`, `"0s"` or `"0"` turns them off, express buttons excepted |
| `paymentLogoHeight`       | Height of the logos in the payment method cards (default `20px`); the width follows each logo's aspect ratio |

Every token accepts any CSS value and is written as-is, so
`tokens: { sale: "var(--brand-sale)" }` follows a variable of your own site
(see [Follow your site's theme](#follow-your-sites-theme)). A value with a `;`
is dropped. What no token changes: the select's chevron (`#8a8a8a`, an image),
the white tile behind payment logos drawn for white, the default cart
trigger's hover (it sits in your page; pass `className` to style it), focus
ring widths, icon sizes and font weights.

### What stays untouched

- The trigger button (`className`, `children`, `numberOfProductsInCartOptions`) and
  every callback keep their current meaning.
- The appearance lives in the checkout component only. It is not a global setting
  and does not reuse the panel's `setTheme`.
- The express buttons (Apple Pay, Google Pay, InPost Pay, Revolut Pay) keep
  their own artwork and fonts. The cart sets their height (48 px; InPost's is
  its own), the artwork colour for the panel (see **Express buttons** under
  1.32.0) and the space around them; its reset skips their DOM.
- The drawer is full width in the compact layout (below 640 px, or at most
  500 px high), 380 px from 640 px and 420 px from 1200 px. To change the
  width outside the compact layout, pass the `panelWidth`
  token or set `--bitsnap-checkout-panel-width` on `[data-bitsnap-checkout]` in
  your CSS (for example `[data-bitsnap-checkout] { --bitsnap-checkout-panel-width: 480px; }`).
  A width class or a plain width rule on the `panel` slot loses.
- The country picker is the browser's native `<select>`, inside the panel. Its
  list is drawn by the browser in the cart's `color-scheme` (`colorScheme`
  token); `countryTrigger` styles the field.

## Returns

`BitsnapReturns` is the customer return flow: email, verification code, orders,
line and quantity selection, confirmation, result, plus a list of earlier returns
with their status. The views are themeable from the start, with the same
`appearance` shape as the checkout. It needs the same stylesheet
(`bitsnap-react/dist/index.css`).

```tsx
import { BitsnapReturns } from "bitsnap-react";
import "bitsnap-react/dist/index.css";

function ReturnsPage() {
  return <BitsnapReturns projectID="your-project-id" />;
}
```

It is an inline page section, not an overlay, and it is safe to render on the
server.

**Upgrading from 1.6.0.** 1.6.0 code keeps working without changes, imported
from `bitsnap-react` or `bitsnap-react/returns`. Both paths now export this
implementation.
- **`BitsnapReturns` props:** it still accepts the `Environment` enum, `theme.brandColor` (prefer `appearance.tokens`) and the old text keys (`title`, `email`, `sendCode`, `code`, `verify`, `orders`, `submit`, `note`, `loading`, `history`).
- **Provider:** `BitsnapReturnsProvider` is an alias of `ReturnsProvider`.
- **Hooks:** they accept both the 1.6.0 calls (`useReturnOrders(pageSize, pageToken)`, `useMyReturns(pageSize, pageToken)`) and the new object form. Their results include the 1.6.0 fields (`data`, `mutateAsync`, `startSession`, `verifySession`, `starting`, `verifying`) next to the new ones.
- **Visual change:** the widget now uses the new themed views.
- **Wording:** without `texts`, the wording follows the library locale (`setLocale`). 1.6.0 was always English.

| Prop                | Meaning                                                                    |
| ------------------- | -------------------------------------------------------------------------- |
| `projectID`         | Bitsnap project ID                                                          |
| `host`              | API host. Falls back to `setCustomHost`, then `https://bitsnap.pl`         |
| `environment`       | `"production"` (default) or `"test"`                                        |
| `appearance`        | `{ theme, tokens, elements }`, see below                                    |
| `texts`             | Partial text overrides, see [Texts](#texts)                                 |
| `locale`            | Locale of texts, dates and money. Defaults to `getLocale()`                 |
| `panelAccessToken`  | Customer panel token; skips email and code, see [Panel](#returns-in-the-customer-panel) |
| `className`         | Class of the themed root element                                            |

The session token lives in React state and `sessionStorage` (one key per project),
never in `localStorage`, and is never logged. An expired session returns the flow
to the email step.

### Shared brand

One object can style the checkout and the returns views:

```tsx
import { BitsnapCheckout, BitsnapReturns } from "bitsnap-react";

const brand = {
  theme: "light",
  tokens: {
    fontFamily: '"Inter", sans-serif',
    buttonBackground: "#635bff",
    buttonForeground: "#ffffff",
    radius: "12px",
  },
} as const;

<BitsnapCheckout projectID="your-project-id" appearance={brand} />
<BitsnapReturns
  projectID="your-project-id"
  appearance={{
    ...brand,
    elements: {
      title: { style: { fontFamily: '"Georgia", serif' } },
      submitButton: { className: "store-primary-button" },
    },
  }}
/>
```

`theme` is `"light"` or `"dark"`. The default for returns is `"light"`; the
checkout keeps its `"dark"` default. `elements` take `{ className, style }`,
merged after the built-in classes and styles, exactly like the checkout slots.

### Return tokens

The returns views use the checkout tokens, plus five more. `overlay` is
checkout-only and ignored by returns.

| Token                     | Applies to                                                 | Returns only |
| ------------------------- | ---------------------------------------------------------- | ------------ |
| `fontFamily`, `fontSize`  | All returns views                                          |              |
| `background`              | Page background                                            |              |
| `surface`                 | Cards, summaries, loading skeletons                         |              |
| `foreground`              | Titles, names, amounts                                     |              |
| `mutedForeground`         | Descriptions, dates, hints                                  |              |
| `border`                  | Cards, inputs, separators                                   |              |
| `buttonBackground`        | Primary buttons                                            |              |
| `buttonForeground`        | Primary buttons                                            |              |
| `buttonHoverBackground`   | Primary buttons on hover                                    |              |
| `hoverSurface`            | Secondary buttons, selectable cards                         |              |
| `focusRing`               | Focus rings                                                |              |
| `error`                   | Error messages                                             |              |
| `radius`                  | Rounded elements                                           |              |
| `success`                 | Result screen, completed and refunded statuses              | yes          |
| `warning`                 | Statuses that need attention                                | yes          |
| `badgeBackground`         | Status badges                                              | yes          |
| `badgeForeground`         | Status badges                                              | yes          |
| `inputBackground`         | Text inputs and the note field                              | yes          |

### Return slots

Slots are exported as `RETURNS_SLOT_NAMES` and rendered as
`data-bitsnap-returns-slot` attributes.

| Group                     | Slots                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Frame                     | `root`, `header`, `title`, `description`, `backButton`, `stepIndicator`, `error`, `emptyState`, `skeleton`                  |
| Auth                      | `emailForm`, `emailInput`, `codeForm`, `codeInput`, `resendButton`, `logoutButton`                                         |
| Orders                    | `orderList`, `orderCard`, `orderReference`, `orderDate`, `orderTotal`, `pagination`                                         |
| Selection                 | `lineList`, `line`, `lineName`, `linePrice`, `lineQuantityControl`, `quantityButton`, `quantityInput`, `lineIneligibleReason`, `noteInput` |
| Confirmation and result   | `summary`, `submitButton`, `secondaryButton`, `successState`, `returnReference`, `returnInstructions`                       |
| My returns                | `returnList`, `returnCard`, `statusBadge`, `history`, `historyEntry`                                                       |

### Texts

Both `BitsnapCheckout` and `BitsnapReturns` accept a `texts` prop: a partial
object that overrides the default strings whatever the locale. Without it the
strings are unchanged, and `setLocale`/`getLocale` keep working. For different
copy per language, pass a different object.

```tsx
<BitsnapCheckout
  projectID="your-project-id"
  texts={{ cart: "Your basket", nextStep: "Pay now" }}
/>

<BitsnapReturns
  projectID="your-project-id"
  locale="en"
  texts={{
    emailStepTitle: "Return a product",
    successDescription: "We'll email you once it arrives.",
    statusAwaitingReceipt: "On its way to us",
  }}
/>
```

Checkout keys (`CheckoutTexts`): `cart`, `emptyCart`, `total`, `delivery`,
`chooseCountry`, `nextStep`, `unavailableProducts`, `checkoutFailed`,
`noPaymentGateway`, `gatewayNotConfigured`, `shippingNotConfigured`,
`mixedRecurring`, `currencyUnsupported`, `priceChanged`, `paymentMethodLegend`,
`paymentMethodOnline`, `paymentMethodOnlineDescription`,
`paymentMethodManualTransfer`, `paymentMethodManualBlik`,
`paymentMethodManualBoth`, `paymentMethodManualDescription`,
`paymentMethodManualBlikNote`, `paymentMethodCod`,
`paymentMethodCodDescription`, `paymentMethodCodUnavailable`.

### Paying online, by transfer / BLIK to a phone or on delivery

When the shop turned on manual payments with "show at checkout", the cart asks
the buyer how they want to pay before "Go to checkout": online (card, BLIK code,
instant transfer through the shop's gateway) or by hand (bank transfer and/or
BLIK to the seller's phone number; the label follows the accounts the seller
has). The first option is the seller's preferred one and is selected. The
seller's account and phone number are shown only after the order is placed, on
the Bitsnap payment page the cart redirects to; the order waits for the payment
there and the cart is cleared.

When the shop offers cash on delivery and the cart qualifies (delivery to
Poland, at least one shipped product, no subscription), the cart lists
"Płatność przy odbiorze" / "Cash on delivery" last. The buyer pays the courier.
Like any order, the cart is kept until the buyer has finished the order's
details form: the order is then "placed" (or "paid" once the seller marks it)
and its lines leave the cart. A buyer who goes back from the form still has the
cart. The cart asks again when the buyer changes the country; until the answer
arrives it keeps showing the last choice without cash on delivery. If the shop refuses cash on delivery for the order
anyway, the cart shows `paymentMethodCodUnavailable` and asks for the methods
again.

The cart asks `POST /public-commerce/payment-methods` (same body as `/buy`) once
per cart content. `choice: null`, an error, a timeout (5 s) or an older
bitsnap.pl that does not have the endpoint leave the cart as before: no choice
and a plain `/buy`. `/buy` gets `paymentMethod: "online" | "manual" | "cod"`
only when the choice was shown; the choice appears whenever the answer lists
two or more methods this version knows (others are ignored). Apple Pay and Google Pay are online payments and do not
change.

The logos in the cards come from the server, which picks them for the shop's
gateways and accounts (`choice.logos`); the cart only draws them, under each
card's description, and shows none when the answer has none (an older
bitsnap.pl). They are decorative: the card text names the methods, so screen
readers skip them. Style them with the `paymentMethodLogos` (row) and
`paymentMethodLogo` (item) slots and the `paymentLogoHeight` token. A logo the
page cannot load, for example because the site's Content Security Policy does
not allow images from bitsnap.pl in `img-src`, is hidden. Plain logos have no
dark variant, so the server sends artwork that works on both backgrounds or
marks it `chip` (drawn on a white tile); logos load only from the Bitsnap API
origin (the endpoint's, or bitsnap.pl), without a referrer, and others are
dropped.

When "Go to checkout" fails, the cart shows the text of the backend error code
(`noPaymentGateway`, `gatewayNotConfigured`, `shippingNotConfigured`,
`mixedRecurring`, `currencyUnsupported`; `unavailableProducts` for
`product-not-found`). A `price-changed` answer marks the changed lines with
`priceUpdated` instead and the next click continues. Server errors (5xx, `internal`) and `invalid-request`
show `checkoutFailed`. For any other 4xx code the cart shows the message sent
by the server, else `checkoutFailed`. It never shows the bare code, and never
a message that is HTML, multi-line, longer than 200 characters or a stack
trace.

These keys were added in 1.11.0. If you type your own language
objects, use `Partial<CheckoutTexts>` (the `texts` prop already accepts it) so
that they keep compiling when new keys appear.

Returns keys (`ReturnsTexts`) cover each step (`emailStepTitle`,
`codeStepDescription`, `ordersEmpty`, `confirmationSubmit`, `successTitle`,
`myReturnsTitle`, ...), the request statuses (`statusSubmitted`,
`statusApproved`, `statusAwaitingReceipt`, `statusReceived`, `statusRefunded`,
`statusFallback`, ...) and the error messages (`errorGeneric`,
`errorInvalidCode`, `errorSessionExpired`, ...). Strings with placeholders such
as `{reference}` or `{count}` keep them in overrides. See `ReturnsTexts` and
`CheckoutTexts` in the type declarations for the full list and the placeholders.

### Custom layout

Compose your own page from the step components under `ReturnsProvider`. The
provider holds the session, appearance, texts and the transport, and renders the
themed root. Each step takes small navigation callbacks and the IDs it needs, and
throws a clear error when rendered outside the provider.

```tsx
import {
  ReturnsConfirmation,
  ReturnsEmailStep,
  ReturnsCodeStep,
  ReturnsOrderDetail,
  ReturnsOrderList,
  ReturnsProvider,
  ReturnsResult,
  useReturnSession,
  type SelectedReturnLine,
} from "bitsnap-react";

function Flow() {
  const { isAuthenticated } = useReturnSession();
  const [step, setStep] = useState<"email" | "code" | "orders" | "order" | "confirm" | "done">("email");
  const [orderId, setOrderId] = useState("");
  const [items, setItems] = useState<SelectedReturnLine[]>([]);
  const [note, setNote] = useState("");
  const [returnId, setReturnId] = useState("");

  if (!isAuthenticated) {
    return step === "code" ? (
      <ReturnsCodeStep onBack={() => setStep("email")} />
    ) : (
      <ReturnsEmailStep onSubmitted={() => setStep("code")} />
    );
  }
  if (step === "order") {
    return (
      <ReturnsOrderDetail
        orderId={orderId}
        initialItems={items}
        initialNote={note}
        onBack={() => setStep("orders")}
        onContinue={(selection) => {
          setItems(selection.items);
          setNote(selection.note);
          setStep("confirm");
        }}
      />
    );
  }
  if (step === "confirm") {
    return (
      <ReturnsConfirmation
        orderId={orderId}
        items={items}
        note={note}
        onBack={() => setStep("order")}
        onSubmitted={(id) => {
          setReturnId(id);
          setStep("done");
        }}
      />
    );
  }
  if (step === "done") {
    return <ReturnsResult returnId={returnId} onContinue={() => setStep("orders")} />;
  }
  return (
    <ReturnsOrderList
      onSelectOrder={(id) => {
        setOrderId(id);
        setStep("order");
      }}
    />
  );
}

<ReturnsProvider projectID="your-project-id" appearance={brand}>
  <Flow />
</ReturnsProvider>;
```

Available steps: `ReturnsEmailStep`, `ReturnsCodeStep`, `ReturnsOrderList`
(`onSelectOrder`, `onOpenMyReturns`, `showLogout`), `ReturnsOrderDetail`,
`ReturnsConfirmation`, `ReturnsResult`, `ReturnsMyReturnsList` and
`ReturnsMyReturnDetail`. Each accepts its own `className`. A session left in
`sessionStorage` is picked up on the next visit, so `useReturnSession().status`
is `"hydrating"` until the provider has read it on the client.

### Headless hooks

To build the markup yourself, use the hooks under `ReturnsProvider`: they return
data, loading and error state, and actions, and no markup.

| Hook                         | Returns                                                                 |
| ---------------------------- | ----------------------------------------------------------------------- |
| `useReturnSession()`         | `status`, `isAuthenticated`, `start(email)`, `verify(code)`, `resend()`, `logout()`, `error` |
| `useReturnOrders(options?)`  | Paged returnable `orders`, `total`, `next()`, `previous()`, `refetch()` |
| `useReturnableOrder(id)`     | `order` with per-line eligibility, `returnHistory`                      |
| `useCreateReturn()`          | `submit({ orderId, items, note })`; retries reuse one idempotency key    |
| `useMyReturns(options?)`     | Paged earlier returns                                                   |
| `useMyReturn(id)`            | One return with its status and history                                  |

```tsx
function Orders() {
  const { orders, isLoading, errorKey } = useReturnOrders();
  if (isLoading) return null;
  return <ul>{orders.map((order) => <li key={order.canonicalOrderId}>{order.displayReference}</li>)}</ul>;
}
```

A request that fails with `SESSION_EXPIRED` drops the session, so
`useReturnSession().status` becomes `"anonymous"`.

### CSS only

Everything is also addressable without props. The root carries
`data-bitsnap-returns` and the theme class (`light` or `dark`), and every slot
carries `data-bitsnap-returns-slot`. The library rules sit in `@layer components`,
so ordinary stylesheets win:

```css
/* the theme is applied as inline custom properties, so overrides need !important */
[data-bitsnap-returns] {
  --bitsnap-returns-button-background: #635bff !important;
  --bitsnap-returns-radius: 12px !important;
}

[data-bitsnap-returns-slot="orderCard"]:hover {
  border-color: #635bff;
}

[data-bitsnap-returns-slot="line"][data-ineligible] {
  opacity: 0.5;
}
```

Token variables are named `--bitsnap-returns-<token in kebab case>`, for example
`--bitsnap-returns-muted-foreground`.

### Returns in the customer panel

The `Panel` has a Returns screen (`/panel?state=returns`, with `orderId` and
`returnId` in the URL for the selected order and return). It is built from the
step components above and reuses the panel login: the panel access token is
exchanged for a returns session, so the customer sees their orders with no
second code, and there is no email, code or logout step. When the panel session
has expired, the customer is sent to the panel login.

```tsx
<Panel
  returnsAppearance={{ theme: "light", tokens: { buttonBackground: "#635bff" } }}
  returnsTexts={{ ordersTitle: "Choose an order to return" }}
/>
```

| Prop                | Meaning                                                                         |
| ------------------- | ------------------------------------------------------------------------------- |
| `returnsAppearance` | `ReturnsAppearance` of the screen                                                |
| `returnsTexts`      | `Partial<ReturnsTexts>` of the screen                                            |

Without `returnsAppearance`, `buttonBackground` and `focusRing` come from the
panel's `theme.colors.brand` (set with `setTheme`) and `buttonForeground` is
chosen for contrast. Other panel screens and `setTheme` are unchanged. The
navigation label follows `setLocale` ("Zwroty" / "Returns").

## Product list

`ProductList` renders a shop's product catalog: a responsive grid of cards with
image, name, price, "add to cart" and pagination. It is the same component the
Bitsnap custom-domain shop home page uses, and it can be embedded on any site.
It needs the same stylesheet (`bitsnap-react/dist/index.css`) and is safe to
render on the server.

```tsx
import { ProductList } from "bitsnap-react";
import "bitsnap-react/dist/index.css";

function ShopPage() {
  return (
    <ProductList
      projectID="your-project-id"
      locale="pl-PL"
      pageSize={24}
      productHref={(product) => `https://shop.example.com/p/${product.uniqueSlug}`}
    />
  );
}
```

Import it from `bitsnap-react/catalog` when you do not use the checkout on that
page: the entry exposes only the list and its hook, and the cart (the heavy
part of the package) is loaded on the first "Add to cart" click, or never when
you pass `onAddToCart`. The CommonJS build of the entry re-exports
`bitsnap-react`, so it shares state with it but is not lean; use ESM for the
smaller entry.

```tsx
import { ProductList, useProducts, useCategories, fetchCategories } from "bitsnap-react/catalog";
```

### Props

| Prop                 | Meaning                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `projectID`          | Project (shop) ID. Required.                                                                         |
| `host`               | Backend origin. Defaults to `https://bitsnap.pl` (or what `setCustomHost` set at first render). `""` = same origin. |
| `locale`             | Language of the texts, price format and product translations. Defaults to `pl-PL`.                   |
| `pageSize`           | Products per page, 1 to 48. Defaults to 24.                                                          |
| `search`             | Text filter. A change goes back to page 1.                                                           |
| `category`           | Category slug, comma-separated list, or array of slugs (max 10). A change goes back to page 1. Since 1.37.0. |
| `sort`               | Sort key (`manual`, `newest`, `updated`, `name_asc`, `name_desc`, `price_asc`, `price_desc`, `bestselling`). Omitted uses the single category's or shop's default. Since 1.37.0. |
| `showCategoryFilter` | Show category filter chips above the grid (hidden when the shop has no visible categories). Defaults to `false`. Since 1.37.0. |
| `showSort`           | Show a sort selector above the grid. Defaults to `false`. Since 1.37.0.                              |
| `initialCategories`  | Visible categories loaded on the server for `showCategoryFilter` (skips the initial client fetch). Since 1.37.0. |
| `onCategoryChange`   | `(category: string \| undefined) => void`. Called when a category chip is picked (`undefined` for all). Since 1.37.0. |
| `onSortChange`       | `(sort: ProductSortKey \| undefined) => void`. Called when a sort option is picked (`undefined` for default). Since 1.37.0. |
| `showCategoryDescription` | Show the single selected category's `descriptionHtml` above the grid (client only, after mount). Defaults to `true`. Since 1.38.0. |
| `initialData`        | First page (`{ items, totalCount }`) fetched on the server. Always used for the first request (so it must be page 1 for the same props). |
| `productHref`        | `(product) => string`. Defaults to the relative `/p/{uniqueSlug}`, which works on a custom domain.   |
| `appearance`         | `{ theme, tokens, elements }`, like the checkout. Light theme by default.                            |
| `texts`              | `Partial<ProductListTexts>`. Polish and English defaults, picked by `locale`.                        |
| `renderItem`         | `(product, context) => ReactNode` replaces the content of a card (`context` has `href`, `price`).    |
| `onAddToCart`        | `(product) => void \| Promise<void>`. Replaces the default add to cart.                              |
| `showCartOnAdd`      | Open the cart drawer after the default add to cart. Defaults to `true`.                              |
| `showRating`         | Show the product's review rating on cards and ask for it (`?rating=1`). Defaults to `false`. Since 1.25.0. |
| `className`          | Class of the root element.                                                                           |

Prices are in minor units (grosze, cents), as everywhere else in the library.
Cards show "od {price}" when the variants differ in price, a struck-through
regular price for discounts and an "unavailable" state for products out of
stock. Products with a ready 3D model (`has3d`, sent by Bitsnap servers with
3D support) get a small "3D" badge in the top right corner (slot
`model3dBadge`, texts `model3d` / `model3dLabel`).

Products priced by a quote (`quoteOnly`, since 1.28.0: 3D prints, services
with a quote) show "Wyceń" / "Get a quote" (text `quote`) instead of the
price, with no regular price, unless the backend also sends `quoteShowsPrice`
(a service with an automatic price: "250,00 zł", or "od 5,00 zł" with
`priceFrom`). They never get "Add to cart"; the card links to the product
page, where the buyer asks for the quote.

### Add to cart

Products the backend marks `addToCart` (a single price, not a subscription) get
an "Add to cart" button. By default it calls `Bitsnap.addProductToCart` with
quantity 1 and then opens the cart (`BitsnapCheckout` must be mounted on the
page, see [Checkout appearance](#checkout-appearance)). The list aligns the
cart's project ID and host from the list's `projectID`/`host` props, but only
when the page has not set them yet (`setProjectID`, `setCustomHost`, or the
cart script tag). When the page cart already belongs to another project or
host, the list does not take it over: it logs a warning and shows the error
message, so pass `onAddToCart` there. The cart item is `cartItemId ?? id`, the
variant ID for single-variant products. The default action also passes the
card's `productHref` as the cart item's `url`, so the image and name in the
cart link back to the product page.
Products with variants or a subscription link to the product page ("Wybierz" /
"Zobacz"). Pass `onAddToCart` to do something else, for example to use your own
cart.

### Rating on cards (`showRating`, since 1.25.0)

```tsx
<ProductList projectID="your-project-id" showRating initialData={firstPageWithRatings} />
```

With `showRating` every request of the list (the first page without
`initialData`, pagination, search, retry) adds `rating=1`, and the backend adds
`rating: { average, count }` to products with at least one published review
(`average` has one decimal, 0 to 5; `count` is at least 1). Fetch `initialData`
with `&rating=1` too, or the first page has no stars. A card with a rating shows
a star, the average and the count, "★ 4,8 (12)" (decimal comma for Polish,
point for English), right above the price; a card without one shows nothing.
Screen readers hear one sentence, "Ocena 4,8 na 5, 12 opinii" / "Rated 4.8 out
of 5, 12 reviews" (texts `ratingLabel`, `reviewsOne`, `reviewsFew`,
`reviewsMany`, `reviewsOther`, plural forms by `Intl.PluralRules`); the star and
the numbers are `aria-hidden`. The star is amber (lighter in the dark theme),
set it with the `ratingStar` token; slots `rating`, `ratingStar`,
`ratingCount`. Without `showRating` nothing changes: no `rating` parameter and
the same markup as 1.24.0, even when the data carries `rating`.

### Badges (since 1.39.0)

The server resolves badges per product ("-25%", "Wyprzedane", "Wkrótce",
"Ostatnie sztuki", "Nowość") and sends them as `badges` on the list item; the
card draws them over the image, coloured by `tone`. Nothing to turn on. The
seller sets the rules in the Bitsnap dashboard.

- Tones: `neutral`, `info`, `new`, `sale`, `warning`, each a background and a
  text token (`badgeSaleBackground`, `badgeSaleForeground`, ...). Target one
  badge from CSS with `[data-bitsnap-products-slot="badgeItem"][data-key="new"]`.
- Discounted cards show the struck 30-day lowest price with the caption
  `lowestPriceCaption` under the price. `sale` is never drawn without it.
- In `renderItem`, draw `context.badges` (sale already filtered) rather than
  `product.badges`, and keep `sale` next to `context.compareAtPrice`.

### Categories and sorting (since 1.37.0)

```tsx
<ProductList
  projectID="your-project-id"
  showCategoryFilter
  showSort
  initialData={firstPage}
  initialCategories={categories}
/>
```

Both controls are opt-in and off by default: omitting `showCategoryFilter`,
`showSort`, `category` and `sort` keeps requests and markup identical to
1.36.0.

- **`showCategoryFilter`**: loads visible categories from
  `GET {host}/api/integrations/{projectID}/public-commerce/categories` (or uses
  `initialCategories` without fetching) and renders accessible filter chips
  (`role="group"` with `aria-pressed` buttons) above the grid. When the shop
  has no visible categories, the chips are hidden.
- **`showSort`**: renders a labeled `<select>` with "Domyślne" / "Default"
  (omits `sort`, letting a single category's `defaultSort` or the shop default
  apply) plus buyer sort options (`newest`, `bestselling`, `price_asc`,
  `price_desc`, `name_asc`, `name_desc`; `manual` and `updated` also appear if
  passed as the active `sort`).
- **Controlled or uncontrolled**: pass `showCategoryFilter` / `showSort` alone
  for built-in state, or pass `category` + `onCategoryChange` and/or `sort` +
  `onSortChange` to sync with your own URL or state.

### Category icons and intros (since 1.38.0)

- **Icons**: a category with `imageUrl` shows it before its name in the chip.
  Resize with `appearance.tokens.categoryIconSize` (or the CSS variable
  `--bitsnap-products-category-icon-size`); values above `1.75rem` are capped
  so every chip keeps the same height. Style it through the `categoryIcon`
  slot. Icons are shown as uploaded: a dark icon on a selected (dark) chip
  in the light theme may need a light variant.
- **Intro**: when exactly one category is selected (by chip or `category`
  prop) and it has `descriptionHtml`, the description renders above the grid
  in `<div class="bitsnap-products__intro" data-bitsnap-products-slot="categoryIntro">`.
  Allowed: `p`, `br`, `h2`-`h4`, `strong`/`b`, `em`/`i`, `u`, `s`, `ul`/`ol`/`li`,
  `blockquote`, and `a` with an https or mailto `href` (forced
  `rel="noopener noreferrer"`, plus `target="_blank"` on https links); every other tag is unwrapped
  or dropped, every other attribute removed. Server rendering: the
  description needs a DOM to be sanitised, so it appears only after the
  component mounts (one layout shift). `showCategoryDescription={false}`
  turns it off.

### Server rendering

```tsx
const firstPage = await fetch(
  "https://bitsnap.pl/api/integrations/your-project-id/public-commerce/product-list?limit=24&offset=0",
).then((response) => response.json());

<ProductList projectID="your-project-id" pageSize={24} initialData={firstPage} />;
```

Without `initialData` the server renders a loading skeleton and the browser
fetches the first page. The component never reads `window` while rendering.

### Appearance and texts

```tsx
<ProductList
  projectID="your-project-id"
  appearance={{
    theme: "dark",
    tokens: { buttonBackground: "#635bff", radius: "12px", fontFamily: "Inter" },
    elements: { card: { className: "my-card" }, name: { style: { fontSize: 18 } } },
  }}
  texts={{ addToCart: "Do koszyka" }}
/>
```

Tokens: `fontFamily`, `fontSize`, `background`, `surface`, `foreground`,
`mutedForeground`, `border`, `buttonBackground`, `buttonForeground`,
`buttonHoverBackground`, `hoverSurface`, `focusRing`, `error`, `badgeBackground`,
`badgeForeground`, `badgeNeutralBackground`, `badgeNeutralForeground`,
`badgeInfoBackground`, `badgeInfoForeground`, `badgeNewBackground`,
`badgeNewForeground`, `badgeSaleBackground`, `badgeSaleForeground`,
`badgeWarningBackground`, `badgeWarningForeground`, `radius`, `ratingStar`,
`categoryIconSize`. Slots (`PRODUCT_LIST_SLOT_NAMES`, also exposed as
`data-bitsnap-products-slot`): `root`, `toolbar`, `categories`, `categoryChip`,
`categoryIcon`, `categoryIntro`, `sort`, `sortLabel`, `sortSelect`, `grid`, `card`, `cardLink`, `image`,
`imagePlaceholder`, `body`, `name`, `description`, `price`, `comparePrice`,
`lowestPriceCaption`, `rating`, `ratingStar`, `ratingCount`, `badge`, `badges`,
`badgeItem`, `model3dBadge`, `actions`, `addToCartButton`, `selectButton`, `message`, `pagination`,
`paginationButton`, `pageIndicator`, `emptyState`, `error`, `retryButton`,
`skeleton`. All rules are scoped to `[data-bitsnap-products]`.

### `useProducts`

Build your own layout on the same data:

```tsx
const { products, totalCount, page, pageCount, setPage, isLoading, error, refetch } =
  useProducts({
    projectID: "your-project-id",
    pageSize: 12,
    search,
    category: "kursy",
    sort: "price_asc",
  });
```

It uses a plain `fetch` without credentials, does not read the global project ID
or host, aborts the request when the inputs change, does nothing during server
rendering and uses `initialData` for the first request instead of fetching
(so it must be page 1 for the same options). If the catalog shrinks below the
current page, `page` falls back to the last page. `page` starts at 1; `products` keeps the previous page while the next one
loads.

### `useCategories` and `fetchCategories` (since 1.37.0)

```tsx
import { fetchCategories, useCategories } from "bitsnap-react/catalog";

// Server (or anywhere without React):
const { items } = await fetchCategories({ projectID: "your-project-id" });

// Client hook (plain useState/useEffect, no React Query, credentials: "omit"):
const { categories, isLoading, error, refetch } = useCategories({
  projectID: "your-project-id",
  initialData: items, // optional: skips the first client fetch
});
```

Both `useCategories` and `fetchCategories` are exported from `bitsnap-react`
and `bitsnap-react/catalog`. Each category has `{ id, slug, name, description,
defaultSort, productCount, imageUrl, descriptionHtml }` (the last two since
1.38.0, `null` when missing; `descriptionHtml` is server-sanitised, sanitise it
again before rendering it yourself). Pass `enabled: false` to `useCategories` to defer
fetching until needed.

### Embedding on your own site (CORS)

The list calls `GET {host}/api/integrations/{projectID}/public-commerce/product-list`
(and `GET {host}/api/integrations/{projectID}/public-commerce/categories` when
`showCategoryFilter`, `useCategories` or a single-category intro is used) from the browser. The domain of
the embedding site must be known to the project: add it to the project's site,
success or cancel URLs, or to the allowed domains in the Bitsnap dashboard.
Otherwise the browser blocks the response. On a Bitsnap custom domain nothing has
to be configured.

## Shop search (`bitsnap-react/search`, since 1.58.0)

A search box for the shop: products, categories, pages, and short answers about
returns, delivery, terms and contact. It needs only the public project ID, no
key, no `setProjectID` and no stylesheet import. The browser asks Bitsnap, the
server only renders the empty box. Three ways to use it: the component
`ShopSearch`, the hook `useShopSearch` for your own markup, and a
[script](#script-tag-without-react) for pages without React.

A shop with its own Next.js front end searches products and categories, links to
its own pages and adds a group of its own:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { ShopSearch, type SearchGroup } from "bitsnap-react/search";

const groups: SearchGroup[] = [
  {
    id: "designers",
    title: "Designers",
    items: [{ title: "Anna Kowalska", href: "/designers/anna-kowalska", snippet: "Mugs and bowls" }],
  },
];

export function SiteSearch({ projectID }: { projectID: string }) {
  const router = useRouter();
  return (
    <ShopSearch
      projectID={projectID}
      locale="en"
      kinds={["product", "category"]}
      productHref={(product) => `/shop/product/${product.slug}`}
      categoryHref={(category) => `/shop/category/${category.slug}`}
      resultsHref="/search"
      groups={groups}
      navigate={(href) => router.push(href)}
    />
  );
}
```

**Before you publish**, enter the site's domain in Bitsnap settings → Branding →
"Adres strony internetowej" (website address), or the browser blocks the answers
(CORS). `localhost` works without it.

### Search props

| Prop | Meaning |
| --- | --- |
| `projectID` | Public project ID. Required. |
| `host` | Origin of the API, see [Which `host`](#which-host). |
| `locale` | Language of the answers, texts and prices. Defaults to `pl-PL`; `en*` gives English texts. |
| `kinds` | Only these results: `product`, `category`, `site_page`, `site_section`, `faq`, `legal`, `returns`, `zip_page`, `own_result`. Defaults to all. Answer cards are separate. |
| `category`, `sort`, `inStockOnly`, `limit` | Narrow and order the results: category slug or slugs (at most 10), `relevance` / `bestselling` / `price_asc` / `price_desc`, only products in stock, 1 to 48 results of all kinds together (10). |
| `answerCards` | `false` leaves out the answers about returns, delivery, terms and contact. |
| `mode` | `inline` (default): a box with a dropdown. `trigger`: a button that opens an overlay. `overlay`: only the overlay, opened with `open`. |
| `open`, `onOpenChange` | Controlled overlay, for `trigger` and `overlay`. |
| `defaultQuery` | Text in the box at the start. It is searched when the buyer first opens the search: a press in the box, typing or an arrow key. |
| `resultsHref` | Your page with all results. A string gets `?q=`, a function gets the query. Enter and "See all results" go there; without it Enter only searches. |
| `productHref`, `categoryHref` | `(item) => string \| null \| undefined`. Your own addresses. `null`: this result is shown without a link. `undefined`, or no function: the shop's address on Bitsnap. |
| `navigate` | `(href) => void`, your router. Called with a path for a plain click or Enter on a result, or "See all results", of the same origin. New tabs, other sites and links in answer cards stay with the browser. |
| `groups` | Your own groups of results, below. |
| `texts` | `Partial<SearchTexts>`, over the Polish or English texts. |
| `appearance` | `{ theme, tokens, elements }`, below. |

### Your own groups

A group is `{ id, title, items, limit? }`, an item `{ title, href, snippet?, imageUrl? }`,
and a group shows at most 6 items unless `limit` says otherwise. `items` is

- a list, which the component filters: every word of the query must be in the
  title or the snippet, whatever the case and accents. A new list shows at once,
  also for the query already in the box, or
- a function that finds the items itself, for example in your blog:
  `async (query, signal) => (await fetch("/api/blog?q=" + encodeURIComponent(query), { signal })).json()`.
  When it throws, only its group is hidden.

A function runs once per query (and again when the search is repeated after a 429
or an error), not when the data it reads changes. So data that you load yourself
belongs in a list: `items: posts ?? []`, not `items: () => posts ?? []`,
which would stay empty until the buyer types something else.

Groups do not depend on Bitsnap: they show also when the shop has no search or
the API does not answer.

### Which `host`

| Where the page is | `host` |
| --- | --- |
| Your own site | Leave it out: `https://bitsnap.pl` |
| `bitsnap.pl` or the shop's `*.bitsnap.site` | Leave it out: the page's own origin |
| The shop's own domain connected to Bitsnap | `""` (same origin) |
| A website uploaded to Bitsnap as a ZIP | `"https://bitsnap.pl"`: it serves no API, also under `*.bitsnap.site` |

### When something fails

The search never throws and never breaks the page. When the API is down, or the
shop has search switched off (404), the box stays, a calm line says that results
are not available, and your own groups and "See all results" still work. After
a 429 it waits 5 seconds, longer after every further one (up to a minute), and
asks again by itself while the search is open and the tab is visible; the hook asks
while the tab is visible. A product without a readable price shows no price, never 0.

### Your own markup: `useShopSearch`

The hook does the same work and draws nothing. It takes the data props above
(from `projectID` to `answerCards`, the links, `navigate`, `groups` and
`defaultQuery`) and `offset` for paging. Here `defaultQuery` is searched on
mount, which suits a results page. It is only the first text, so give the
component a `key` with the query:

```tsx
"use client";

import { useShopSearch } from "bitsnap-react/search";

// In the page: <Results key={q} projectID={projectID} query={q} />
export function Results({ projectID, query }: { projectID: string; query: string }) {
  const search = useShopSearch({ projectID, defaultQuery: query, limit: 24, kinds: ["product"] });
  return (
    <>
      <input {...search.inputProps} aria-label="Search the shop" />
      {search.error && (
        <p>
          Results are not available.{" "}
          {/* After a 429 the search asks again by itself. */}
          {search.error.status !== 429 && <button onClick={search.retry}>Try again</button>}
        </p>
      )}
      {search.relaxedQuery && <p>Similar results</p>}
      <ul>
        {search.products.map((product) => (
          <li key={product.id}><a {...search.getLinkProps(product)}>{product.title}</a></li>
        ))}
      </ul>
    </>
  );
}
```

- Results: `products`, `categories`, `pages`, `ownResults`, `answerCards`, `groups`,
  `totalCount`, `relaxedQuery`, and the raw `answer` with its `answerQuery`.
- State: `query`, `status` (`idle` below 2 characters, `loading`, `ready`, `error`),
  `isLoading`, `error` (`{ status, code }`; `error.status === 404` means that the shop has no search).
- Actions: `setQuery` (searches after a 200 ms pause), `searchNow`, `retry`. During the
  pause after a 429 `retry` does nothing, so do not show its button then.
- `getLinkProps(result)` gives an `<a>` its address, the click count and your router.
  `resolveHref(target)` gives only a safe address, also for the links of answer
  cards; then count the click with `trackClick(result)`.
- `price.amountMinor` is in minor units. `price: null` means: show no price, and
  "Get a quote" when `quoteOnly` is true.

Without React there are `fetchShopSearch`, `sendShopSearchClick` and `safeSearchHref`.
Call them from the browser too: the limits are per IP address. The fields of the
answer are in the [Shop search API](https://docs.bitsnap.pl/en/reference/shop-search-api/).

### Search appearance

```tsx
<ShopSearch
  projectID="your-project-id"
  mode="trigger"
  appearance={{
    theme: "auto", // light (default) | dark | auto (system preference)
    tokens: { accent: "var(--brand)", radius: "6px" },
    elements: { root: { className: "hidden md:block" }, itemTitle: { style: { fontWeight: 600 } } },
  }}
/>
```

Tokens: `fontFamily`, `fontSize`, `background`, `surface`, `foreground`,
`mutedForeground`, `border`, `controlBorder`, `hoverSurface`, `activeSurface`,
`accent`, `sale`, `overlay`, `radius`, `controlRadius`, `controlHeight`, `shadow`,
`panelWidth`. Each is also a CSS variable (`--bitsnap-search-accent`,
`--bitsnap-search-control-radius`, ...) that your CSS may set.

`elements` takes a `style` for every slot, and a `className` only for `root`: a
single class on another slot would lose to the component's own styles. In your
CSS start from the class of the root. This selector always wins:

```css
/* elements: { root: { className: "my-search" } } */
.my-search[data-bitsnap-search] [data-bitsnap-search-slot="itemTitle"] {
  font-weight: 700;
}
```

Slots (`SEARCH_SLOT_NAMES`): `root`, `trigger`, `field`,
`input`, `clearButton`, `closeButton`, `panel`, `dialog`, `results`, `hint`,
`notice`, `retryButton`, `empty`, `skeleton`, `card`, `cardTitle`, `cardLink`,
`group`, `groupTitle`, `item`, `itemImage`, `itemTitle`, `itemSnippet`,
`itemPrice`, `itemMeta`, `allResults`.

With a Content Security Policy allow the API in `connect-src`, the pictures in
`img-src`, and `'unsafe-inline'` in `style-src` (the component writes a `<style>`).

### Script tag without React

```html
<div id="search"></div>
<script async src="https://bitsnap.pl/embed/v1/bitsnap-search.js"
  data-project="your-project-id" data-target="#search"
  data-kinds="product,category" data-product-href="/shop/product/{slug}"
  data-results-href="/search"></script>
```

The same search in a Shadow DOM. Without `data-target` it stands where the tag is
in `<body>`; from `<head>` it is a round button in a corner that opens the overlay.

| Attribute | Meaning |
| --- | --- |
| `data-project` | Public project ID. Required. |
| `data-target` | CSS selector of the place. A second script tag on the page needs its own. |
| `data-position` | Corner of the round button: `bottom-left` (default) or `bottom-right`. |
| `data-product-href`, `data-category-href` | Pattern of your addresses with `{slug}` or `{id}`. |
| `data-mode`, `data-host`, `data-locale`, `data-kinds`, `data-category`, `data-sort`, `data-limit`, `data-in-stock-only`, `data-answer-cards`, `data-results-href` | As the props. Lists are comma separated. `true`, `1` or an empty value is on, `false` or `0` is off. The locale defaults to `<html lang>`. |
| `data-placeholder`, `data-theme`, `data-accent` | Text in the empty box, theme, accent colour. |

Groups, texts and the full `appearance` go through JavaScript. The queue works
before and after the script loads:

```html
<script>
  (window.BitsnapSearchQueue ||= []).push(["update", {
    groups: [{ id: "blog", title: "Blog", items: [{ title: "How to care for a mug", href: "/blog/mug" }] }],
  }]);
</script>
```

`window.BitsnapSearch` has `update(options)`, `open()` and `close()` for the search
of the tag, `mount(element, options)` for another one (it returns `update`, `open`,
`close` and `destroy`) and `version`. Options are the props of `ShopSearch`. `update`
merges: `texts` by text, `appearance.tokens` by token, `appearance.elements` by slot;
`undefined` takes away a single text, token, slot or plain option (not `texts` or
`appearance` as a whole). Page CSS does not reach into the Shadow DOM, but the
`--bitsnap-search-*` variables and `elements[slot].style` do (give lengths a unit:
`"4px"`, not `4`). The styles take the `nonce` of the script tag. Keys typed in the
box do not trigger the shortcuts of your page.

## Shop reviews (`ShopTestimonials`, since 1.43.0)

Shows a shop's published reviews: average rating and count, a responsive grid of
review cards, the buyers' photos in a photo viewer, the shop's replies, and a
"Pokaż więcej" button that appends the next page. Import it from `bitsnap-react`
or `bitsnap-react/catalog` and load its stylesheet once:

```tsx
import { ShopTestimonials } from "bitsnap-react/catalog";
import "bitsnap-react/testimonials.css"; // or "bitsnap-react/dist/index.css", which contains it

<ShopTestimonials projectID="PROJECT_ID" />;
```

Data: `GET {host}/api/integrations/{projectID}/public-commerce/testimonials?limit&offset[&rating=1..5][&product=<productId>]`,
public (no API key), CORS like the product list. `limit` is 1 to 100. A 429
answer carries `Retry-After`. The answer:

```ts
type ShopTestimonialsResponse = {
  testimonials: {
    id: string;
    customerName: string;          // "Anonim" when isAnonymous
    isAnonymous: boolean;
    photoUrl?: string;
    images: string[];              // buyer photos
    rating: number;                // 1-5 (0 on old reviews: no stars)
    message: string;
    createdAt: string;             // ISO 8601
    verifiedPurchase: boolean;
    reviewedProducts: { productId: string; productName: string; productImageUrl?: string }[];
    reply?: { message: string; authorName: string; createdAt: string; updatedAt?: string };
  }[];
  totalCount: number;              // reviews matching the filter
  summary: { count: number; averageRating?: number; countsByRating: { rating: number; count: number }[] };
};
```

The answer is parsed defensively: unknown fields are ignored, missing ones get
defaults, non-http(s) image URLs are dropped, and an anonymous review never
keeps a name or avatar.

### Props

| Prop           | Description |
| -------------- | ----------- |
| `projectID`    | Project (shop) ID. Required. |
| `host`         | Backend origin. Defaults to `https://bitsnap.pl`; `""` sends same-origin requests (custom domain). |
| `locale`       | `"pl"` (default) or `"en"`; any `en-*` locale is English. Also formats dates and numbers. |
| `initialData`  | First page fetched on the server (offset 0, same `limit`, `productID`, `rating`). The first render uses it: the HTML matches the server's and no request is sent. |
| `limit`        | Reviews per page, 1 to 100. Defaults to 6. |
| `productID`    | Only the reviews of this product (`&product=`). |
| `rating`       | Only reviews with this rating, 1 to 5. |
| `appearance`   | `{ theme, tokens, elements }`, like `ProductList`. |
| `texts`        | Partial overrides of `ShopTestimonialsTexts` (Polish and English defaults). |
| `renderHeader` | `(context) => ReactNode`: replaces the header (`summary`, `average`, `countText`, `texts`). Return `null` to hide it. |
| `renderItem`   | `(testimonial, context) => ReactNode`: replaces a card's content (`author`, `date`, `ratingLabel`, `openPhoto(index)`). |
| `renderEmpty`  | `(texts) => ReactNode`: replaces the empty state. |
| `renderError`  | `({ error, retry, texts }) => ReactNode`: replaces the error state. |
| `className`    | Class of the root `<section>`. |

### Server rendering (Next.js)

Fetch the first page on the server and pass it as `initialData`. The reviews
are then in the HTML, and the browser makes no request until "Pokaż więcej":

```tsx
// app/opinie/page.tsx (server component)
import { fetchShopTestimonials } from "bitsnap-react/catalog";
import { Reviews } from "./reviews";

export const revalidate = 60;

export default async function Page() {
  const projectID = process.env.BITSNAP_PROJECT_ID!;
  const initialData = await fetchShopTestimonials({
    projectID,
    host: "https://bitsnap.pl",
    limit: 6, // the same page size as the component's `limit`
    offset: 0,
  }).catch(() => undefined); // without it the component fetches in the browser
  return <Reviews projectID={projectID} initialData={initialData} />;
}
```

```tsx
// app/opinie/reviews.tsx
"use client";

import { ShopTestimonials, type ShopTestimonialsResponse } from "bitsnap-react/catalog";
import "bitsnap-react/testimonials.css";

export function Reviews(props: { projectID: string; initialData?: ShopTestimonialsResponse }) {
  return <ShopTestimonials {...props} limit={6} locale="pl" />;
}
```

Without `initialData` the server renders a loading skeleton and the browser
fetches the first page. Dates are formatted in UTC, so server and browser agree.

### Appearance

Tokens are CSS variables on the root (`--bitsnap-testimonials-*`); the
stylesheet falls back to the light palette. `fontFamily`, `fontSize`,
`gridMinWidth` (default `280px`), `background`, `surface`, `foreground`,
`mutedForeground`, `border`, `buttonBackground`, `buttonForeground`,
`buttonHoverBackground`, `focusRing`, `error`, `ratingStar`, `ratingStarEmpty`,
`badgeBackground`, `badgeForeground`, `replyBackground`, `overlay`, `radius`.
`theme: "dark"` switches the preset and sets
`data-bitsnap-testimonials-theme="dark"`. Every element carries
`data-bitsnap-testimonials-slot="<name>"` (`SHOP_TESTIMONIALS_SLOT_NAMES`:
`card`, `author`, `stars`, `photo`, `reply`, `showMoreButton`, `lightbox`, ...),
and `appearance.elements.<slot>` adds a `className` or `style`. The stylesheet
is unlayered and every rule is at most `[data-bitsnap-testimonials] .bst-x`, so
your rule "SDK selector plus one class" wins.

### Photo viewer

A thumbnail opens a modal dialog (`role="dialog"`, `aria-modal`): Esc or the
backdrop closes it, the arrow keys and the buttons switch photos, Tab stays
inside, and focus returns to the thumbnail. Alt texts come from `texts.photoAlt`.

### `useShopTestimonials` and `fetchShopTestimonials`

`useShopTestimonials(options)` returns `{ testimonials, totalCount, summary,
isLoading, isLoadingMore, hasMore, error, loadMore, refetch }` for a custom
layout. `fetchShopTestimonials(query)` loads one page (also on the server) and
throws `ShopTestimonialsError` (`status`, `code`, `retryAfter`) on an error answer.

## Google reviews (`GoogleReviews`, since 1.44.0)

Shows the shop's Google Business Profile reviews, which Bitsnap copies from
Google once the seller connects the profile and switches the display on. Import
it from `bitsnap-react` or `bitsnap-react/catalog` and load its stylesheet once:

```tsx
import { GoogleReviews } from "bitsnap-react/catalog";
import "bitsnap-react/google-reviews.css"; // or "bitsnap-react/dist/index.css", which contains it

<GoogleReviews projectID="PROJECT_ID" />;
```

The component renders **nothing** while it loads, when there is nothing to show
(the seller has not connected Google, switched the display off, or the copy is
older than 30 days), and on an error. So it can sit on every shop page; pass
`initialData` to avoid the block appearing after the page has loaded.

The block calls the backend from the browser, so the site's origin must be one of the
project's CORS hosts (see [Embedding on your own site (CORS)](#embedding-on-your-own-site-cors)).
Otherwise the browser blocks the answer and the block silently renders nothing.

Data: `GET {host}/api/integrations/{projectID}/public-commerce/google-reviews?limit=N`,
public (no API key), CORS like the testimonials. `limit` is 1 to 50 (default
10; the component clamps it). Newest first; there is no rating filter or sort
option, as Google does not allow filtering reviews. `Cache-Control: public,
max-age=300`; a 429 answer carries `Retry-After`. The answer:

```ts
type GoogleReviewsResponse = {
  googleReviews: null | {
    locationTitle: string;
    mapsUri: string | null;          // https only
    averageRating: number | null;
    totalReviewCount: number | null;
    fetchedAt: string;               // ISO 8601
    reviews: {
      reviewID: string;
      authorName: string;            // "" when anonymous
      authorPhotoUrl: string | null; // https only
      isAnonymous: boolean;
      starRating: number;            // 1-5
      comment: string;               // may be "" (rating only)
      createTime: string;            // ISO 8601
      updateTime: string;            // ISO 8601
      reply: { comment: string; updateTime: string } | null;
    }[];
  };
};
```

The answer is parsed defensively: non-https URLs are dropped, an anonymous
review never keeps a name or photo, and a review without an id is skipped.

### Caching

Data kept on a server-rendered or static page must be revalidated (for example every
300 s, at most daily). Otherwise reviews stay visible after the seller switches the
display off or disconnects Google, and a copy must never outlive the 30-day limit.

### Display rules (Google Business Profile policy)

The component follows them; keep them when you build your own layout with
`useGoogleReviews`:

- Always a separate block: never mix Google reviews with the shop's own reviews
  (`ShopTestimonials`) and never merge them into one average.
- Visible attribution ("Opinie z Google" / "Google reviews") and, when `mapsUri`
  is present, a link to it ("Zobacz w Google" / "View on Google") that opens in
  a new tab with `rel="noopener noreferrer"`.
- Do not imitate Google's UI and do not show Google's logo (text attribution is
  enough).
- No schema.org, JSON-LD or `AggregateRating` markup for these reviews.
- Author photos load with `referrerPolicy="no-referrer"` and `loading="lazy"`;
  anonymous reviews show "Anonim" / "Anonymous" and no photo.
- The root carries the class `ph-no-capture`, which keeps review text and names
  out of PostHog autocapture.
- If you override `texts.heading`, keep the Google attribution in it ("Opinie z Google" /
  "Google reviews").

### Props

| Prop          | Description |
| ------------- | ----------- |
| `projectID`   | Project (shop) ID. Required. |
| `host`        | Backend origin. Defaults to `https://bitsnap.pl`; `""` sends same-origin requests (custom domain). |
| `limit`       | How many reviews, 1 to 50. Defaults to 10. |
| `initialData` | The answer fetched on the server with `fetchGoogleReviews` (same `limit`): the reviews, or `null` for "nothing to show". The first render uses it and no request is sent. While the props stay the same, a changed `initialData` is ignored (as in `ShopTestimonials`). |
| `showReplies` | Show the owner's replies. Defaults to `true`. |
| `locale`      | `"pl"` (default) or `"en"`; any `en-*` locale is English. Also formats dates and numbers. |
| `appearance`  | `{ theme, tokens, elements }`, like `ShopTestimonials`. |
| `texts`       | Partial overrides of `GoogleReviewsTexts` (Polish and English defaults). |
| `className`   | Class of the root `<section>` (added next to `ph-no-capture`). |

The layout is a responsive grid (one column on phones); set the `gridMinWidth`
token to `"100%"` for a single column.

### Server rendering (Next.js)

```tsx
// app/opinie/page.tsx (server component)
import { fetchGoogleReviews } from "bitsnap-react/catalog";
import { Google } from "./google";

export const revalidate = 300;

export default async function Page() {
  const projectID = process.env.BITSNAP_PROJECT_ID!;
  const initialData = await fetchGoogleReviews({ projectID, host: "https://bitsnap.pl", limit: 10 })
    .catch(() => null); // on an error the block stays hidden
  return <Google projectID={projectID} initialData={initialData} />;
}
```

```tsx
// app/opinie/google.tsx
"use client";

import { GoogleReviews, type GoogleReviewsData } from "bitsnap-react/catalog";
import "bitsnap-react/google-reviews.css";

export function Google(props: { projectID: string; initialData: GoogleReviewsData | null }) {
  return <GoogleReviews {...props} limit={10} locale="pl" />;
}
```

On a server without React you can also use `getGoogleReviews` from `bitsnap-js/backend`
(`BitsnapBackend.getGoogleReviews`): it returns the same shape as `GoogleReviewsData`.

Dates are formatted in UTC (the date of the last edit, as on Google), so server
and browser agree.

### Appearance

Tokens are CSS variables on the root (`--bitsnap-google-reviews-*`); the
stylesheet falls back to the light palette. `fontFamily`, `fontSize`,
`gridMinWidth` (default `280px`), `background`, `surface`, `foreground`,
`mutedForeground`, `border`, `link`, `focusRing`, `ratingStar`,
`ratingStarEmpty`, `avatarBackground`, `avatarForeground`, `replyBackground`,
`radius`. `theme: "dark"` switches the preset and sets
`data-bitsnap-google-reviews-theme="dark"`. Every element carries
`data-bitsnap-google-reviews-slot="<name>"` (`GOOGLE_REVIEWS_SLOT_NAMES`:
`header`, `heading`, `summary`, `mapsLink`, `list`, `card`, `avatar`, `author`,
`date`, `stars`, `comment`, `commentToggle`, `reply`, ...), and
`appearance.elements.<slot>` adds a `className` or `style`. The stylesheet is
unlayered and every rule is at most `[data-bitsnap-google-reviews] .bgr-x`, so
your rule "SDK selector plus one class" wins.

### `useGoogleReviews` and `fetchGoogleReviews`

`useGoogleReviews(options)` returns `{ googleReviews, isLoading, error, refetch }`
for a custom layout (`googleReviews` is `null` for "nothing to show").
`fetchGoogleReviews(query)` loads the reviews (also on the server), resolves to
`null` when there is nothing to show, and throws `GoogleReviewsError` (`status`,
`code`, `retryAfter`) on an error answer.

## 3D product viewer (`bitsnap-react/viewer3d`)

An interactive 3D model of a product: slow auto-rotation (about one turn per
34 s, paused while the buyer drags and when off screen or in a background tab,
off with `prefers-reduced-motion`), models over 10 MB load only after a click
("Pokaż model 3D (24 MB)"), full screen with a buy bar, a gesture hint shown once
per browser, phones keep scrolling the page until the buyer taps the model.

The subpath is **ESM only** and needs three optional peer dependencies:

```bash
npm install three @react-three/fiber @react-three/drei
```

```tsx
import { Product3DViewer } from "bitsnap-react/viewer3d";

<Product3DViewer
  projectID="your-project-id"
  productId="prodv2_..."
  variantId={selectedVariantId} // optional; switching swaps the model in place
/>;
```

The viewer reads `GET {host}/api/integrations/{projectID}/public-commerce/products?ids={productId}&include=model3d`
(the endpoint the cart already uses) and renders `fallback` (nothing by
default) while loading, when the product or the chosen variant has no ready
model, and on servers without 3D support. three and React Three Fiber load
with `import()` only once the model may be shown, never during the server
render; the main `bitsnap-react` and `bitsnap-react/catalog` entries never
reach them, so pages without the viewer do not grow.

| Prop            | Description                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| `productId`     | Bitsnap product ID (or a variant ID).                                                                        |
| `variantId`     | The variant the page shows. A variant without its own model shows the product's.                             |
| `projectID`     | Defaults to `setProjectID`.                                                                                  |
| `host`          | Backend origin. Defaults to `https://bitsnap.pl` / `setCustomHost`. On a custom domain pass the domain.     |
| `locale`        | `pl-PL` (default) or `en*`.                                                                                  |
| `decoderPath`   | Draco decoder folder. Default: three's decoder on jsDelivr for the installed `three` revision (see below).   |
| `renderBuyBar`  | `({ product, variant, close }) => ReactNode`: the bar of the full screen view. Default: name, price, "Dodaj do koszyka" (Bitsnap cart, loaded on click). |
| `productUrl`    | Product page stored with the cart item by the default bar. Defaults to the current page.                    |
| `fallback`      | Rendered when there is nothing to show.                                                                      |
| `reportHref`    | "Zgłoś ten model" link (DSA notice form); the viewer adds `url` with the page address.                       |
| `startSignal`   | Bump the number to start loading now, a big model included (for your own "View in 3D" button).              |
| `hideNotes`     | Hide the disclaimer, report link and model facts under the viewer.                                           |
| `texts`         | Overrides of any string (`Viewer3DCopy`).                                                                    |
| `appearance`    | `{ background, foreground, muted, border, accent, radius }`, or set `--bitsnap-viewer3d-*` in your CSS.      |

`useProduct3DModel(productId, variantId?, { projectID, host, locale })` returns
`{ status: "loading" | "ready" | "none" | "error", model, product, variant, retry }`
for your own layout, and `Model3DViewer` renders a model you already have
(`model`, `productName`, plus the props above).

**Draco decoder.** Compressed models need the Draco decoder. By default the
viewer loads three's own decoder files from
`https://cdn.jsdelivr.net/npm/three@0.<REVISION>.0/examples/jsm/libs/draco/gltf/`,
matching the `three` you installed (jsDelivr allows any origin). To self-host,
copy `node_modules/three/examples/jsm/libs/draco/gltf/` to your site and pass
`decoderPath="/draco/"`. A Content-Security-Policy needs `connect-src` for the
file host (`files.bitsnap.pl`) and the decoder host, `worker-src blob:` and
`'wasm-unsafe-eval'` (Meshopt).

**CORS.** Model files are served from `files.bitsnap.pl` with
`Access-Control-Allow-Origin: *` for model paths; the product request follows
the same rules as the product list (see below).

## Paid chat and channels (`ChatThread`, `Channel`, `bitsnap-react/chat`)

Buyer side of the Bitsnap chat: a private thread with the creator for a
service product with a reply pack, and community channels. The customer panel
shows them on the **Wiadomości** screen; the widgets work on any page.

```tsx
import { BitsnapCheckout, ChatThread, Channel } from "bitsnap-react";
import "bitsnap-react/dist/index.css";

<div style={{ height: 600 }}>
  <ChatThread projectID="PROJECT_ID" productId="prodv2_..." token={buyerToken} />
</div>
<Channel projectID="PROJECT_ID" channelId="CHANNEL_ID" token={buyerToken} />
<BitsnapCheckout projectID="PROJECT_ID" /> {/* for "Kup pakiet" */}
```

- `ChatThread` and `Channel` from `bitsnap-react` load the chat on demand.
  `bitsnap-react/chat` exports the same components eagerly plus
  `createChatClient`, `useConversation`, `PanelMessages` and the texts.
- **Credential.** `token` is a `bcht_` buyer token your server gets from
  `POST /api/v1/chat/buyer-token` (API key, server side only). Without it the
  widget uses this browser's customer panel session (after `PanelLogin`).
- **Project.** `projectID` is the shop's project id: the cart uses it and it is
  sent as `X-Bitsnap-Project`. Pass `chatProjectID` when the chat service
  needs another id (it accepts the numeric project id).
- **URLs.** `apiUrl` defaults to `https://chat.bitsnap.pl` (the panel takes
  `chat_api_url` from the products answer). Live updates use a short-lived NATS
  token (`POST /v1/realtime/token`) over WebSocket; `@nats-io/nats-core` is
  imported only when a conversation opens. When the socket fails the widget
  polls every `pollIntervalMs` (8 s) and tries the socket again a minute later.
- **Lock.** No replies left: the buyer can still write and the lock offers
  "Kup pakiet". Expired pack: the conversation is read only. No pack or no
  channel grant: only the lock. The default action adds `buyProductId` (or the
  locked product) to the page cart and opens it; pass `onBuy` for your own
  checkout.
- **Sending.** A message shows as pending from the `202` until the live
  `message.created`; refusals show their reason (links, banned words, media,
  cooldown with the wait, blocked, muted) with "Popraw" or "Wyślij ponownie".
- Report (`spam`, `abuse`, `illegal`, `other` + note), mute notifications of a
  thread, and deleted messages as a placeholder.
- Texts: `texts` over Polish and English tables (`getChatTexts`), language from
  `locale`.

# Examples

1. `BitsnapCheckout` Component:

```tsx
import { BitsnapCheckout } from "bitsnap-react";

function MyComponent() {
  return (
    <BitsnapCheckout
      projectID="your-project-id"
      onVisibleChange={(isVisible) =>
        console.log("Cart visibility:", isVisible)
      }
      className="custom-class"
    >
      {/* Optional custom cart trigger button content */}
      <span>My Custom Cart Button</span>
    </BitsnapCheckout>
  );
}
```

2. `setProjectID`:

```tsx
import { setProjectID } from "bitsnap-react";

// Set the project ID globally
setProjectID("your-project-id");
```

3. Cart Methods:

```tsx
import { Bitsnap } from "bitsnap-react";

// Modern approach using namespace
async function handleCart() {
  // Add product to cart
  await Bitsnap.addProductToCart(
    "product-id",
    2,
    { customField: "value" },
    // Optional: the cart links the item's image and name to this page.
    { url: "https://shop.example.com/p/product-slug" },
  );

  // Show cart
  Bitsnap.showCart();

  // Hide cart
  Bitsnap.hideCart();
}

// Legacy approach (deprecated)
async function legacyHandleCart() {
  await addProductToCart("product-id", 1);
  showCart();
  hideCart();
}
```

5. Creating Checkout/Payment (server-side only):

`createCheckout` sends an `Authorization: Bearer` header, so a browser key would
be visible to anyone loading your page. Create the checkout in a server route or
server action and redirect the browser to the returned URL:

```ts
// app/api/bitsnap/checkout/route.ts
import { Bitsnap, type LinkRequest } from "bitsnap-js";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const projectID = process.env.BITSNAP_PROJECT_ID;
  const apiKey = process.env.BITSNAP_API_KEY;
  if (!projectID || !apiKey) {
    return new Response("Not configured", { status: 500 });
  }

  // Pick the fields you accept. Do not forward a raw client body to the API.
  const { items } = (await request.json()) as {
    items?: Array<{ id: string; quantity: number }>;
  };
  if (!items?.length) {
    return new Response("No items", { status: 400 });
  }

  const linkRequest: LinkRequest = {
    items,
    details: {
      email: "customer@example.com",
      name: "John Doe",
      address: {
        name: "John Doe",
        line1: "123 Street",
        city: "City",
        country: "US",
      },
    },
    askForAddress: true,
    askForPhone: true,
    apiKey,
    testMode: true,
  };

  const result = await Bitsnap.createCheckout(projectID, linkRequest);

  // The SDK does not check the HTTP status. Check that a URL came back.
  if (!result.redirectURL) {
    return new Response("Checkout failed", { status: 502 });
  }
  return Response.json({ url: result.redirectURL });
}
```

`bitsnap-react` also exports its own `createCheckout(request)`. It takes the same
request and sends `apiKey` as an `Authorization: Bearer` header, so it is
**server-side only**: calling it from a client component, an island or any
browser bundle would expose the project API key to every visitor. A normal
checkout needs no key at all. For a keyed server checkout use
`Bitsnap.createCheckout(projectID, request)` from `bitsnap-js`.

On success `createCheckout` returns `{ status: "ok", redirectURL }`. A failed
response no longer throws and no longer yields an undefined `redirectURL`: it
returns an `Err` with `status: "error"` instead (`result.ERR === true`), typed
as `CreateCheckoutResult`. Check `result.status === "ok"` before reading
`redirectURL`. `result.error` is the backend code (`invalid-request`,
`product-not-available`, `product-not-found`, `no-payment-gateway`,
`gateway-not-configured`, `shipping-not-configured`, `mixed-recurring`,
`currency-unsupported`, `price-changed`, `internal`). New backends send
`internal` for their own failures; `internal-error` is what the library uses
when an older backend sent no code. `result.data` is a `BuyErrorData`
(`{ message?, itemIds?, comingSoonUrl? }`; `comingSoonUrl` only from
`createPaymentURL`, since 1.46.0), except for `item-ids-not-found`
(`ITEM_IDS_NOT_FOUND`), where it is the array of ids; both are exported.
`message` is the reason sent by the server, when it was usable. `result.type`
is `internal` for 5xx and `badInput` for 4xx.

```tsx
import { ITEM_IDS_NOT_FOUND, type BuyErrorData } from "bitsnap-react";

if (result.status === "error") {
  if (result.error === ITEM_IDS_NOT_FOUND) {
    const ids = result.data as string[];
  } else {
    const { message } = (result.data ?? {}) as BuyErrorData;
  }
}
```

`createPaymentURL` returns the same errors: the backend code in `error`,
`type: "badInput"` for 4xx (`"internal"` for 5xx) and `data: { message }`.
When the backend lists unavailable products (`itemIds`) under
`product-not-available` or `product-not-found` (or sends no code), the error is
`item-ids-not-found` and `data` is the array of ids. With any other code the
code is kept and the ids are in `data.itemIds`.

```tsx
// Client component: no key, only the returned URL.
const { url } = await fetch("/api/bitsnap/checkout", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ items: [{ id: "product-id", quantity: 1 }] }),
}).then((r) => r.json());
window.location.href = url;
```

Without a key, the browser can still create a normal checkout for a public
product by adding it to the cart and calling `Bitsnap.showCart()`. Only server
test checkout needs `apiKey`.

6. Webhook Handler (server-side only):

`handleWebhook` is exported by `bitsnap-js`, not by `bitsnap-react`. Install
`bitsnap-js` and run this in a server route.

```ts
// app/api/bitsnap/webhook/route.ts
import { Event, handleWebhook } from "bitsnap-js";

export const runtime = "nodejs";

export async function processWebhook(req: Request) {
  const webhookSecret = process.env.BITSNAP_WEBHOOK_SECRET;
  if (!webhookSecret) return new Response("Not configured", { status: 500 });

  // Pass the raw body and the full URL. Never call req.json() first.
  const payload = await req.text();
  const headers = Object.fromEntries(req.headers);

  const result = await handleWebhook(payload, req.url, headers, webhookSecret);

  if (result.isErr) {
    console.error("Webhook error:", result.error);
    return new Response("Invalid signature", { status: 401 });
  }

  // Process the webhook event
  const { projectId, environment, eventData } = result;

  // Parsed enums are numeric. Compare against the exported Event enum,
  // not against the string "TRANSACTION_SUCCESS".
  switch (eventData?.event) {
    case Event.TRANSACTION_SUCCESS:
      // Handle successful transaction
      break;
    case Event.TRANSACTION_FAILURE:
      // Handle failed transaction
      break;
    // Handle other events...
  }
}
```

Complete Example:

```tsx
"use client";

import {
  BitsnapCheckout,
  setProjectID,
  setCustomHost,
  Bitsnap,
} from "bitsnap-react";

// Configure globally
setProjectID("your-project-id");
setCustomHost("https://your-custom-host.com");

function Store() {
  async function handleBuyNow(productId: string) {
    // Add to cart
    await Bitsnap.addProductToCart(productId, 1);

    // Show cart
    Bitsnap.showCart();
  }

  // A hosted checkout link without an API key: create it in a server route
  // (see "Creating Checkout/Payment" above) and follow the returned URL.
  async function processCheckout(
    items: Array<{ id: string; quantity: number }>,
  ) {
    const response = await fetch("/api/bitsnap/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    if (!response.ok) {
      console.error("Checkout failed");
      return;
    }
    const { url } = await response.json();
    window.location.href = url;
  }

  return (
    <div>
      <button onClick={() => handleBuyNow("product-123")}>Buy Now</button>

      <BitsnapCheckout
        projectID="your-project-id"
        onVisibleChange={(isVisible) => {
          console.log("Cart visibility changed:", isVisible);
        }}
      />
    </div>
  );
}
```

`createCheckout` and `handleWebhook` are not part of this client bundle: the
keyed checkout and webhook verification belong to `bitsnap-js` on the server.

---

## Capabilities

### Authentication:

- Email-based login with OTP verification
- Session management
- Logout functionality

### Product Management:

- Browse purchased products
- View product details
- Audio playback with chapter navigation
- File downloads
- Progress tracking

### User Features:

- Profile management
- Order history viewing
- Subscription plan management
- Notification preferences

## Configuration

Before using the Panel components, configure the library globally:

```tsx
import {
  setProjectID,
  setTheme,
  setLoginURL,
  setHost,
  PanelProvider,
} from "bitsnap-react";

// Configure globally - call once at app initialization
setProjectID("your-project-id");
setLoginURL("/panel/login");
setHost("https://api.bitsnap.pl");
// Only when the login page's address has no "login" in it (since 1.60.0):
// setPanelURL("/moje-konto");

// Optional: Set theme
setTheme({
  logoURL: "https://yourdomain.com/logo.png",
  logoDarkURL: "https://yourdomain.com/logo-dark.png",
  colors: {
    brand: "#ff0000",
    brandDark: "#cc0000",
  },
});
```

### Configuration Options

| Function                | Type             | Description                                              |
| ----------------------- | ---------------- | -------------------------------------------------------- |
| `setProjectID`          | `string`         | Your Bitsnap project ID                                  |
| `setLoginURL`           | `string`         | URL for login page (default: `/panel/login`)             |
| `setPanelURL`           | `string`         | Page with the panel, for the way back after signing in (since 1.60.0, see [below](#after-signing-in)) |
| `setHost`               | `string`         | Custom API host URL                                      |
| `setTheme`              | `GetThemeOutput` | Theme configuration (logo, colors)                      |
| `setAllowedReturnOrigins` | `string[]`    | Allowed return URL origins (auto-set by `setProjectID`)  |

### Theme Type

```tsx
interface GetThemeOutput {
  logoURL?: string;
  logoDarkURL?: string;
  colors?: {
    brand?: string;
    brandDark?: string;
  };
}
```

## Usage

Wrap your application with `PanelProvider`:

```tsx
import { PanelProvider } from "bitsnap-react";

function App() {
  return (
    <PanelProvider>
      <YourApp />
    </PanelProvider>
  );
}
```

### Panel Component

The main panel component displays the authenticated user panel with products, orders, and profile.

```tsx
import { Panel } from "bitsnap-react";

function MyPage() {
  return <Panel />;
}
```

### PanelLogin Component

The login component handles email-based authentication with OTP verification.

```tsx
import { PanelLogin } from "bitsnap-react";

function LoginPage() {
  return <PanelLogin />;
}
```

Customers sign in with an e-mail and a 6-digit code. The code field fills in
from the keyboard suggestion or a paste (spaces and dashes are ignored) and
submits on the sixth digit. A pending code survives a reload or an app switch
(`sessionStorage`, up to 10 minutes). Texts are Polish by default; pass
`locale="en"` for English, and `texts` to override any string:

```tsx
<PanelLogin locale="en" texts={{ title: "Welcome back", wrongCode: "That code is wrong." }} />
```

The returns widget and the notifications login use the same code field and
messages.

#### After signing in

The login page sends a signed-in customer to the first of these that is another
page:

1. the address given to `setPanelURL`,
2. its own address without the word "login" (`/panel/login` leads to `/panel/`),
3. the page of the panel that sent the customer to the login page, in this tab.

So `/panel/login` needs nothing. For a login page without "login" in its address
(`/?page_id=12`, `/moje-konto/logowanie`) call `setPanelURL("/moje-konto")` next
to `setLoginURL`: it also serves customers who open the login page directly.
When no page is known, the login page says who is signed in and offers the front
page (`/`) and "Sign out". Before 1.60.0 such a page reloaded itself for ever.

#### Sign in with Google, Apple or Facebook (since 1.60.0)

`PanelLogin` shows the logos of Google, Apple and Facebook in one row above the
e-mail form, for the providers Bitsnap has turned on. "Continue with Google" is
the tooltip and the name for screen readers. The page keeps room for the row
while it asks which providers there are, so the form never moves; when there are
none, that room goes above the logo. The code from the e-mail always stays. On
your own site you need:

1. `bitsnap-react` 1.60.0 or newer,
2. your project ID: `setProjectID("your-project-id")` before `PanelProvider`
   mounts,
3. the address of the site in the project settings on Bitsnap, as the website
   address or the "My account" page, served over `https` on the default port.
   Enter the address only: `https://shop.example.com`. Bitsnap ignores one with
   a path, such as `https://shop.example.com/konto`.

The buttons never show on `localhost`, so try them on the published site.

There is nothing to register with Google, Apple or Facebook, and no script of
theirs runs on your page. The customer goes to the provider and then sees the
name Bitsnap there, comes back to the same login page, and the panel opens. Your
router has to keep the query of the address: the way back adds `bs_auth` or
`bs_auth_error`, and `PanelLogin` removes them at once.

If your server already knows the providers, pass them as
`socialProviders={["google", "apple"]}`: the page then does not ask for them, and
with an empty list it leaves no room.

To leave only the code from the e-mail:

```tsx
<PanelLogin socialLogin={false} />
```

The buttons are also left out where such a sign-in cannot be finished:

- in an `<iframe>` and in the browsers inside apps such as Instagram and
  Facebook,
- when the login page was opened with a `return_url`,
- when the address of the page is not `https`, is longer than 2000 characters,
  or has a parameter that holds an address itself (`?next=https://...`),
- when the browser blocks `localStorage`: a random secret of the sign-in is kept
  there for 35 minutes, longer than a sign-in may take.

If your site sets a Content Security Policy, `connect-src` needs
`https://bitsnap.pl`, as for the rest of the panel. The look of the buttons
follows the brand rules of the providers, so it does not change with your theme.
The texts can be replaced through `texts`: `socialGoogle`, `socialApple`,
`socialFacebook`, `socialNotice`, `socialPrivacy`, `socialDivider`,
`socialSigningIn`, `socialUseCode`, `socialCancelled`, `socialFailed`.

A provider account can be connected to the customer's account once, with a code
from the e-mail. The "Konto" screen of the all-shops panel then lists it under
"Połączone konta" / "Connected accounts", where the customer can disconnect it.
Without a connected account nothing changes on that screen, and a shop's panel
never shows the list. A customer who signed in through a connected account has
to sign in with a code from the e-mail to change the address: the panel says so
and opens the login page at the e-mail form (your `loginURL`, with
`bs_auth_error=use_code`).

## Complete Example

### App Entry Point

```tsx
import {
  setProjectID,
  setTheme,
  setLoginURL,
  setHost,
  PanelProvider,
  Panel,
  PanelLogin,
} from "bitsnap-react";
import { BrowserRouter, Routes, Route } from "react-router-dom";

// Configure at app startup
setProjectID("your-project-id");
setLoginURL("/panel/login");
setHost("https://api.bitsnap.pl");

setTheme({
  logoURL: "https://yourdomain.com/logo.png",
  colors: {
    brand: "#4F46E5",
    brandDark: "#3730A3",
  },
});

export default function App() {
  return (
    <PanelProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/panel" element={<Panel />} />
          <Route path="/panel/login" element={<PanelLogin />} />
        </Routes>
      </BrowserRouter>
    </PanelProvider>
  );
}
```

### Login Page

```tsx
import { PanelLogin } from "bitsnap-react";

export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <PanelLogin />
    </div>
  );
}
```

### Panel Page (Authenticated)

```tsx
import { Panel } from "bitsnap-react";

export default function DashboardPage() {
  return <Panel />;
}
```

## Panel Screens

The panel provides the following screens:

| Screen        | Path                         | Description                        |
| ------------- | ---------------------------- | ---------------------------------- |
| Products      | `/panel`                     | Browse and view purchased products |
| Orders        | `/panel?state=orders`        | View order history and invoices    |
| Profile       | `/panel?state=profile`       | User profile and settings          |
| Notifications | `/panel?state=notifications` | Notification preferences           |
| Plans         | `/panel?state=plans`         | Subscription management            |
| Returns       | `/panel?state=returns`       | Return products, track returns     |
| Messages      | `/panel?state=messages`      | Chats and channels (CHAT and COMMUNITY products) |

## Features Detail

### Products Screen

- Displays all purchased products
- Shows product cards with image, name, and description
- Click to view product details
- Supports audio, file, and ticket products
- "Pliki 3D": purchased 3D model files (download on click with a short-lived
  link, licence, "the seller removed this file"); hidden on servers without 3D
  delivery
- An empty list shows an empty state; only an expired session signs the buyer
  out

### Product Details

- Full product information display
- Audio player with chapter navigation
- File download links
- Progress tracking

### Audio Player

- Chapter selection
- Play/pause controls
- Seek functionality
- Media session integration (lock screen controls)
- Progress persistence

### Order History

- List of all invoices
- Invoice status (paid, unpaid, overdue)
- Download PDF invoices

### Profile

- View email address
- Logout functionality

### Notifications

- Toggle all notifications
- Notification preferences

## Merchant analytics (`bitsnap-react/analytics`)

A small tracker that sends buyer-behaviour events (page views, product views, cart and checkout steps) to Bitsnap, so your dashboard can show visits, sources and funnels. By default it is cookieless: it never uses `localStorage`, `sessionStorage` or IndexedDB, events live in memory and the visitor is recognised on the server by a daily-rotating hash that is never stored. The one exception is the consented `bs_vid_<projectKey>` cookie, described in [Returning visitors](#returning-visitors-the-bs_vid_projectkey-cookie).

What an event holds: the event name, a timestamp, the page host and path (no query string, no fragment), the referrer's host, `utm_*` and `ref` from the landing URL, ids of the product/variant/order involved, and a few numbers (price in minor units, quantity). It never holds names, emails, phone numbers, addresses, IPs, coupon codes, form values or free text.

Tracking stays off when `enabled` is `false`, when the browser sends Global Privacy Control (`navigator.globalPrivacyControl`), or when the browser is automated (`navigator.webdriver`).

**Consent (since 1.42.0).** What the tracker does depends on whether the page has a *consent source*:

- **No consent source** (no Bitsnap banner of your project and no connected consent tool): the tracker measures without consent, as before. A rejection on some other Bitsnap banner on the page still stops it.
- **The Bitsnap banner of your project** ([Bitsnap Consent](#cookie-consent-bitsnap-consent), project scope, or site scope on your own domain): nothing is sent until the visitor grants analytics. Until then the page's events wait in memory (at most 500, gone when the page closes) and go out only on acceptance, so the page on which the visitor accepts is still counted; a refusal drops them, a withdrawal stops tracking. Declare the banner up front with `data-consent-source="bitsnap"` (or `consentSource: "bitsnap"`), so a banner that loads after the tracker still counts; Bitsnap's own pages do that. A declared banner that your project's settings switch off never shows, so from 1.42.1 the page is then measured as one without a banner (a refusal stored earlier still holds).
- **Your own consent tool (CMP)**: connect it and pass its analytics (statistics) choice, see below. It wins over a Bitsnap banner.

With Global Privacy Control, or with a consent source and no granted analytics, checkout requests also carry `X-Bitsnap-Visitor: denied`, so the Bitsnap server does not compute its daily visitor id from the IP and User-Agent either.

#### Your own consent tool (CMP)

Declare the source up front, then report the choice once your tool has loaded it and again on every change:

```html
<script src="https://bitsnap.pl/embed/v1/analytics.js" data-project="pk_…" data-consent-source="external" defer></script>
<script>
  // Cookiebot example: statistics = analytics. Use your tool's own callbacks.
  function reportBitsnapConsent() {
    window.bitsnap = window.bitsnap || { q: [] };
    var granted = !!(window.Cookiebot && Cookiebot.consent && Cookiebot.consent.statistics);
    if (window.bitsnap.consent) window.bitsnap.consent(granted);
    else window.bitsnap.q.push(["consent", granted]);
  }
  window.addEventListener("CookiebotOnConsentReady", reportBitsnapConsent);
  window.addEventListener("CookiebotOnAccept", reportBitsnapConsent);
  window.addEventListener("CookiebotOnDecline", reportBitsnapConsent);
</script>
```

Push the consent call before any queued `track` call, or let the script sort it: queued `consent` calls run first. In a bundle, use the exports of `bitsnap-react/analytics`:

```ts
import { setAnalyticsConsent } from "bitsnap-react/analytics";

// <BitsnapAnalyticsProvider projectKey="pk_…" consentSource="external"> (or initTracker({ …, consentSource: "external" }))
cmp.onChange((choice) => setAnalyticsConsent(choice.statistics === true));
```

`connectConsentManager()` declares the tool without a choice (same as `consentSource: "external"`). Until the first `setAnalyticsConsent(true)`, nothing is sent, no `bs_vid_<projectKey>` cookie is set, and events wait in memory (at most 500, gone when the page closes). `setAnalyticsConsent(false)` drops them and deletes the cookie.

The Bitsnap creator dashboard (`data-source="dashboard"`) is always measured, also with a refusal or Global Privacy Control; it keeps no cookie.

### Script tag

```html
<script src="https://bitsnap.pl/embed/v1/analytics.js" data-project="pk_…" defer></script>
```

The standalone file is `dist/embed/analytics.js` (about 8.5 KB gzipped, no React). It sends a `page_view` on load and when the path changes through `history.pushState`/`replaceState`/back-forward (a change of the query string or hash alone is not a new page). Attributes: `data-project` (required), `data-env="live|test"`, `data-endpoint` (default `https://collect.bitsnap.pl`), `data-auto="on|off"` (default `on`), `data-page-type="shop|catalog|product|cart|checkout|…"`, `data-consent-source="external|bitsnap"` (see Consent above).

Bitsnap's own pages set three more: `data-source="script|storefront|dashboard"` (default `script`), `data-channel="embed|hosted|custom_domain"` (default `embed`) and `data-visitor-id`, a 22-character id that is only honoured with `data-source="dashboard"` (on any other source the collector computes the visitor id itself). With `data-source="dashboard"` the script sends `app_page_view` (with the route) instead of `page_view`. Unknown values fall back to the defaults.

```js
window.bitsnap.track("product_view", { price_minor: 4900, currency: "PLN", availability: "in_stock" }, { product_id: "…" });
window.bitsnap.page("product");

window.bitsnap.consent(true); // your consent tool's analytics choice

// Before the script has loaded, queue calls instead:
(window.bitsnap = window.bitsnap || { q: [] }).q.push(["track", "variant_selected", {}, { product_id: "…" }]);
```

### React

```tsx
import { BitsnapAnalyticsProvider, useAnalytics } from "bitsnap-react/analytics";

<BitsnapAnalyticsProvider projectKey="pk_…" onEvent={(event) => myTool.track(event.event, event.props)}>
  <App />
</BitsnapAnalyticsProvider>;

function Product({ id }: { id: string }) {
  const { track } = useAnalytics();
  // track("product_view", { price_minor, currency, availability }, { product_id: id })
}
```

The provider sends a `page_view` on mount and on every path change (`pushState`, `replaceState`, Back/Forward), like the script tag. Pass `autoPageViews={false}` to turn that off and call `page()` yourself; otherwise drop your own `page()` calls, or each page is counted twice. The same goes for instrumented components used without a provider: they start the automatic page views too, so a manual `page()` next to them double-counts unless you pass `analytics={false}` to them. An automatic page view carries no page type of its own (a component without a provider supplies its own), so it does not inherit one set by an earlier manual `page(type)`. The page views are a per-page singleton too: the page gets exactly one `page_view` per path change however many providers, instrumented components or `analytics.js` embeds it has.

`useAnalytics()` returns no-ops outside the provider and on the server. `onEvent` receives every event before it is sent, so you can forward it to your own tools after your own consent step; it is not called while tracking is off. The tracker is a per-page singleton: the first provider's `projectKey`, `env` and `endpoint` win.

Without React, use the core directly (`startAutoPageViews(() => tracker.page(null))` gives you the same automatic page views): `initTracker({ projectKey })` returns the page's tracker (`track`, `page`, `flush`, `setEnabled`, `onEvent`). Events are batched: sent every 5 seconds, at 20 events, and when the page is hidden (`fetch` with `keepalive`, with `navigator.sendBeacon` as the fallback). Failed sends are not retried.

### Automatic analytics in components

The Bitsnap components report their own events, so a project key is all you need. Each component takes an `analytics` prop:

```tsx
<ProductList projectID="…" />                                  // tracks (default)
<ProductList projectID="…" analytics={false} />                // opt out
<ProductList projectID="…" analytics={{ onEvent: (e) => myTool.track(e.event, e.props), env: "test" }} />
```

`onEvent` receives only the events of that component. `env: "test"` events are stored but never reach the merchant's stats. Parts inside a component inherit its setting; a surrounding `<BitsnapAnalyticsProvider>` owns the tracker and its `onEvent` still sees everything (and its `autoPageViews` decides on the page views). Nothing is written to Storage, cookies only as described under [Returning visitors](#returning-visitors-the-bs_vid_projectkey-cookie), and events carry no personal data (no emails, names, order contents or free text).

| Component | Events |
| --- | --- |
| `ProductList` | `product_list_viewed`, `product_impression` (card ≥50% visible), `product_clicked`, `add_to_cart` |
| `BitsnapCheckout` / `Bitsnap.addProductToCart` | `cart_opened`, `checkout_started`, `add_to_cart`, `remove_from_cart` |
| `ApplePay` | `apple_pay_clicked`, `payment_method_selected`, `delivery_method_selected`, `payment_submitted`, `apple_pay_result` |
| `GooglePay` | `payment_method_selected`, `payment_submitted` |
| Notifications | `availability_signup` |
| Panel | `panel_login`, `panel_order_viewed`, `panel_download` |
| Returns | `return_started`, `return_submitted` |
| Course | `course_opened`, `lesson_started`, `lesson_completed`, `video_progress` (25/50/75/100% of naturally played time), `test_submitted`, `lesson_rated` |

Without a `<BitsnapAnalyticsProvider>`, an instrumented component that starts the tracker also sends the automatic `page_view`s (it does not when `analytics={false}`). The components do not emit `product_view`, `checkout_step_completed`, `checkout_validation_error`, `coupon_applied` or `coupon_rejected` (the drawer hands over to the hosted checkout). Use `useAnalytics()` or the embed script for those. Because the tracker is a per-page singleton, the first project key wins: use one project per page. The course sends nothing in creator preview.

For your own components, `useInstrument(projectKey, analytics)` returns the same `{ track }` helper and `<InstrumentProvider value={instrument}>` shares it with the parts below.

### Returning visitors: the `bs_vid_<projectKey>` cookie

Without a cookie the server can only tell visitors apart for one day. When [Bitsnap Consent](#cookie-consent-bitsnap-consent) (or your own consent tool, connected with `setAnalyticsConsent`) is on the page and the visitor grants **analytics**, the tracker sets one first-party cookie:

| | |
| --- | --- |
| Name | `bs_vid_<projectKey>`, with your bare public project key (like `bitsnap_consent_<projectKey>`). It is per project because consent is: on bitsnap.pl many merchants share one site, and one merchant's consent or refusal must never grant or delete another's id |
| Value | 22 random base64url characters (16 bytes from `crypto.getRandomValues`); not derived from anything about the visitor |
| Lifetime | 390 days (under the 13 months the CNIL allows), set once and not extended on later visits |
| Domain | The widest registrable domain the browser accepts (like Google Analytics), host-only on `localhost` and IP hosts |
| Attributes | `Path=/; SameSite=Lax`, plus `Secure` on https |
| Set when | Bitsnap Consent reports `analytics` granted, on load or on the `bitsnap:consent` event, or your consent tool calls `setAnalyticsConsent(true)` |
| Deleted when | `analytics` is withdrawn or the choice is reset (`setAnalyticsConsent(false)` for your own tool): on the host and every parent domain |

While analytics is granted and the cookie exists, every event carries it as `client_id`, and the requests that create a checkout or payment link (the cart's `/buy` and `/api/payment/link/auto` calls) send it as the `X-Bitsnap-Visitor` header. The server derives a stable visitor id from it, which lets your stats count returning visitors and credit a purchase to the visit that led to it. Without a granted choice (no banner, a refusal, a choice still loading, Global Privacy Control) there is no cookie, no `client_id` and no header, and tracking stays cookieless as before.

The cookie only follows a banner that speaks for the project: a project-scope banner (`scope: "project"`) with the same project key, or, on your own site, a site-scope banner (or a site-scope banner the tracker declared with `data-consent-source="bitsnap"`). With your own consent tool connected, it follows that tool's choice instead. A banner for another project never sets, reads or deletes it, and on bitsnap.pl (and its subdomains) the site-wide choice is bitsnap's own, so only a project-scope choice for your key counts.

Declare the cookie in your banner's cookie list (category `analytics`, purpose "shop statistics: recognising returning visitors", lifetime 13 months): add `{ name: "Bitsnap statistics", category: "analytics", cookies: ["bs_vid_<projectKey>"] }` to `services` in the banner config, with your exact bare project key, which also lets the banner delete it on withdrawal from pages that run no tracker. Do not use a `bs_vid_*` prefix: the banner deletes every cookie that matches it, which on a site shared by several merchants (bitsnap.pl) would wipe other projects' ids too.

### Release notes (1.11.0)

- **The cart shows why it cannot continue to payment.** When `/buy` fails, the cart shows a localized text for the backend code (no payment gateway, delivery not configured, changed price, mixed subscription cart, unsupported currency), else the server's reason, else `checkoutFailed`. It never shows a bare code such as `internal-error`. Older bitsnap.pl responses are read too.
- **`createCheckout` returns an error instead of a broken success.** A failed response returns an `Err` with `status: "error"` (typed `CreateCheckoutResult`) instead of `{ status: "ok", redirectURL: undefined }` or a thrown error. Check `result.status === "ok"` before reading `redirectURL`.
- **`createPaymentURL` errors carry the backend code** in `error` (`badInput` for 4xx, `internal` for 5xx) and `data: { message }`, instead of always `internal-error`.
- **New checkout text keys** (`checkoutFailed`, `noPaymentGateway`, `gatewayNotConfigured`, `shippingNotConfigured`, `mixedRecurring`, `currencyUnsupported`, `priceChanged`). Type your language objects as `Partial<CheckoutTexts>`.

### Release notes (1.10.0)

- **Requires bitsnap.pl with `X-Bitsnap-Visitor` support.** The cart's `/buy` and `/api/payment/link/auto` requests now send that header while analytics is granted, and a server whose CORS preflight does not allow it makes those checkouts fail in the browser. Deploy bitsnap.pl first, then publish and install this version.
- **Page views are now automatic by default.** `<BitsnapAnalyticsProvider>` and instrumented components without a provider send a `page_view` on mount and on every path change. If you call `page()` yourself, pass `autoPageViews={false}` to the provider (and `analytics={false}` to components used without one), or each page is counted twice.
- **Update the consent script too.** The tracker only sets `bs_vid_<projectKey>` for a banner that reports its `scope` and `projectKey` (1.10.0 and later); an older consent script is treated as not speaking for the project, so the tracker stays cookieless.
- **Update `analytics.js` and the npm package together.** Both share one page-wide registry to send a single `page_view` per path change; an older copy of either does not know about it, and the page is counted twice while both run.
- New consented first-party cookie `bs_vid_<projectKey>` and `client_id` on events (see above); declare it in your banner's cookie list by its exact name.

## Your analytics tools (Google Analytics and others, since 1.59.0)

Tools you connect in the Bitsnap dashboard also work on your own website. The package knows none of them by
name: it loads one script from Bitsnap, and that script runs what you connected. A tool that Bitsnap adds later
works without an update of this package.

```tsx
<BitsnapConsent projectKey="pk_…" />
<BitsnapCheckout projectID="…" analyticsTools />
```

**Off by default. Do not turn it on when your site already reports to the same tool** (your own `gtag.js`, Google
Tag Manager or a plugin): every event would count twice. Keep one of the two. The cart also still pushes its
`dataLayer`, Meta and TikTok events for your own tags, as before.

| Event | When |
| --- | --- |
| `cart_added`, `cart_removed` | the cart and `Bitsnap.addProductToCart`, with the price from Bitsnap |
| `cart_viewed` | the cart opens with products in it |
| `checkout_started` | the buyer goes to the payment page (see [Your website](#your-website)), or pays with a wallet or an express button |
| `product_viewed` | you report it, see below |

Paid orders, refunds and renewals go to your tools from the Bitsnap server.

### Pages without the cart, and your own product page

```tsx
import { loadAnalyticsTools, reportShopEvent } from "bitsnap-react/analytics";

useEffect(() => {
  loadAnalyticsTools(projectID); // once per page; not needed next to <BitsnapCheckout analyticsTools>
  reportShopEvent({
    type: "product_viewed",
    currency: "PLN",
    items: [{ itemID: product.id, name: product.name, priceMinor: 1999, quantity: 1 }],
  });
}, [projectID, product.id]);
```

Prices are in minor units (1999 = 19.99). `reportShopEvent` also takes `cart_added`, `cart_removed`, `cart_viewed`
and `checkout_started`, for a cart you draw yourself. `createPaymentURL` and `createCheckout` called in the browser
report `checkout_started` themselves, so do not report it next to them. Never put personal data in an event. Without
React, load the script yourself and push the same events, with `valueMinor` (what the items are worth together):

```html
<script src="https://bitsnap.pl/embed/v1/analytics-tools.js" data-project="pk_…" async></script>
<script>
  (window.__bitsnapEvents ??= []).push({
    type: "product_viewed", valueMinor: 1999, currency: "PLN",
    items: [{ itemID: "prodv2_…", name: "Mug", priceMinor: 1999, quantity: 1 }],
  });
</script>
```

### Consent

Nothing of a tool loads before the visitor agrees to analytics, and at most 200 events wait for the answer.

- **The Bitsnap banner.** Give it your project (`projectKey` or `data-project`), so that it names the connected
  tools. Do not replace `services` or `version` in its `config`. A consent given before you connected a tool does
  not cover it: the banner asks again.
- **Your own consent tool.** Connect it with `connectConsentManager` or `setAnalyticsConsent` (see
  [Merchant analytics](#merchant-analytics-bitsnap-reactanalytics)). Your text has to name the tools. Orders are then
  not tied to the visitor on the server, because Bitsnap cannot tell what the visitor accepted: your tools get the
  events of the page, but not the paid orders. A tool that also needs marketing consent (Google Tag Manager) runs only
  with the Bitsnap banner.
- **No consent tool, or Global Privacy Control:** the tools do not start.

After a withdrawal the tools stop, their cookies and `bs_an_<projectKey>` are removed, and Bitsnap is told to send
nothing more for that consent. The cookie `bs_an_<projectKey>` keeps the ids the tools gave the visitor (one year);
the requests that create an order carry it with the consent in `X-Bitsnap-Analytics`.

### Your website

- Its address must be known to the project, like for [the product list](#embedding-on-your-own-site-cors). On
  another address, `localhost` included, the script says so once in the console and runs nothing.
- With a Content Security Policy allow `https://bitsnap.pl` in `script-src` and `connect-src`, and the addresses of
  the tools you connected.
- The payment page is on Bitsnap's address, where the visitor is asked again and counts as a new one. Each
  `checkout_started` still comes from one page only: from yours when the tools run there and the visitor agreed in the
  Bitsnap banner (`X-Bitsnap-Analytics` then says that your page reported it), otherwise from the payment page. So the
  payment page reports it when you did not turn on `analyticsTools`, when the script is blocked, and with your own
  consent tool.

## Cookie consent (Bitsnap Consent)

An embeddable cookie banner with "Reject all" (outlined) and "Accept all" (filled) side by side in the first layer, per-category settings, light and dark themes, Polish and English texts, and Google Consent Mode v2. It renders in a Shadow DOM, stores only one first-party cookie (`bitsnap_consent`) and never uses `localStorage`.

### Script tag

```html
<script src="https://bitsnap.pl/embed/v1/consent.js" data-project="pk_…" defer></script>
```

The standalone file is `dist/embed/consent.js` (about 16 KB gzipped, no React). Attributes: `data-project`, `data-theme="auto|light|dark"`, `data-locale="auto|pl|en"`, `data-position="center|bottom|bottom-left|bottom-right|bar"` (see [A slim bar](#a-slim-bar-since-1610)), `data-equal-buttons="true|false"` (see [Equal buttons](#equal-buttons)), `data-privacy-url`, `data-scope="project"`, `data-api-host`, `data-collect-host`, `data-gcm="on|off"`, `data-categories="analytics,marketing"` (used when there is no remote config), `data-reload-on-withdraw="true"`.

For a live preview in a settings page, add `data-preview="on"`: the banner is shown on every load, nothing is read from or written to the cookie, and nothing is sent to the collect host. `data-title` and `data-description` replace the banner heading and text (the same options exist as `preview`, `title` and `description` in the core `ConsentOptions`).

With `data-project` the banner loads its config from `/api/consent/config` (3 s timeout, then defaults) and sends each choice to `<collect host>/consent`. When the banner opens on its own (no valid stored choice, or a newer banner version), it also sends one anonymous impression ping per page load, `{ k, action: "shown", bv, host, ts }`: no id, no choice, nothing stored, and none when the visitor reopens the settings. Without a project key nothing leaves the page.

### React

```tsx
import { BitsnapConsent, useConsent } from "bitsnap-react/consent";

<BitsnapConsent projectKey="pk_…" locale="pl" privacyPolicyUrl="/polityka-prywatnosci" />;

function CookieSettings() {
  const { consent, open } = useConsent();
  return <button onClick={open}>Cookie settings ({consent?.c.marketing ? "marketing on" : "marketing off"})</button>;
}
```

`<BitsnapConsent />` renders nothing on the server. A `config` prop (`ConsentConfig`, partial) overrides the project config.

### Equal buttons

By default "Reject all" is outlined and "Accept all" is filled. Both have the same size and stand in the same row. Some EU authorities (Austria, Italy, France) want equal buttons. This option gives them: "Reject all" is then filled exactly like "Accept all" in the first layer. In the settings layer the two buttons are always equal.

```html
<script src="https://bitsnap.pl/embed/v1/consent.js" data-project="pk_…" data-equal-buttons="true" defer></script>
```

```tsx
<BitsnapConsent projectKey="pk_…" config={{ equalButtons: true }} />
```

The project config can carry `equalButtons` as well. A value on the page wins over it, so `false` switches it off; any attribute value other than `true` or `false` is ignored. Changing the option never asks visitors for consent again.

### A slim bar (since 1.61.0)

`data-position="bar"` shows a thin bar at the bottom edge: one line on a computer, at most three short lines on a phone. It has the text, "Settings" and "Privacy policy" as links, and "Reject" and "Accept" as two equal buttons. There is no logo, heading or "Powered by". The page gets as much room at its end as the bar takes, so the bar never hides the last lines.

```html
<script src="https://bitsnap.pl/embed/v1/consent.js" data-project="pk_…" data-locale="en" data-position="bar" data-short-description="Essential cookies always work. With your consent, we collect statistics." defer></script>
```

`data-short-description` is the text of the bar, in the language of `data-locale`. The full description then stands at the top of "Settings". Without it the bar shows the full description. The option is for the script tag only (not `<BitsnapConsent />` or the project config), and it changes only the look: the choice, the cookie and the banner version stay the same.

### Loading scripts after consent

```html
<script type="text/plain" data-bitsnap-consent="marketing" data-src="https://example.com/pixel.js"></script>
<script type="text/plain" data-bitsnap-consent="analytics">/* inline code */</script>
<iframe data-bitsnap-consent="marketing" data-src="https://www.youtube.com/embed/…"></iframe>
```

After consent for the category the placeholder is replaced by a real script (attributes copied, `type` dropped, `data-src` becomes `src`), and an iframe gets its `src`. Categories are `analytics`, `marketing` and `preferences`.

### JavaScript API

```js
BitsnapConsent.get();                  // null or { id, ts, bv, c: { analytics, marketing, preferences } }
BitsnapConsent.on("change", (d) => {}); // returns an unsubscribe function; d.action is accept_all | reject_all | custom | withdraw | reset
BitsnapConsent.open();                 // settings layer; any [data-bitsnap-consent-open] element does the same
BitsnapConsent.acceptAll(); BitsnapConsent.rejectAll(); BitsnapConsent.accept({ analytics: true });
BitsnapConsent.reset();                // clears the choice and asks again
BitsnapConsent.ready;                  // Promise, resolves once config and the stored choice are applied
BitsnapConsent.scope;                  // "global" (bitsnap_consent) or "project" (bitsnap_consent_<projectKey>)
BitsnapConsent.projectKey;             // the bare public project key the banner was started with, or null
```

`window` also receives `CustomEvent("bitsnap:consent", { detail })` on every choice. Categories missing from `accept()` are denied. When a visitor withdraws a category, the cookies listed in `services[].cookies` are deleted (best effort; a trailing `*` matches a prefix), and the page reloads if `reloadOnWithdraw` is set.

### Google Consent Mode v2

If `gtag` or `dataLayer` exists (or `data-gcm="on"`), the script sets `consent default` (everything denied except `security_storage`, `wait_for_update: 500`) before anything else, and `consent update` after each choice: analytics → `analytics_storage`, marketing → `ad_storage`, `ad_user_data`, `ad_personalization`, preferences → `functionality_storage`, `personalization_storage`.

## Live chat (`bitsnap-react/live-chat`)

The chat between a shop and its visitors: a button in the corner and a panel,
both in a Shadow DOM. Turn it on in the Bitsnap dashboard first and add the
site's domain there. This is not the paid chat of
[`bitsnap-react/chat`](#paid-chat-and-channels-chatthread-channel-bitsnap-reactchat).

The dashboard controls the shop name, colours, avatar, AI assistant and file
policy. An existing embed picks these up from the public chat configuration.
Keep AI credentials in the dashboard. The visitor never needs a provider key.
A visitor can choose **Talk to a person** without sending their unfinished draft.
The panel confirms a handoff only after the server pauses the assistant. While
waiting for a reply it checks the thread more frequently for up to 45 seconds.
A timeout or a silent moderation decision never creates a chat message.

Since 1.55.0, an open chat on a compatible server displays a clock while the
message is queued, a check once stored, two checks once received by the
other device, and two checks in the shop colour after the message is viewed.
Each check has a text label. The panel acknowledges only the shop messages it
received. It reports a read when the message is visible in the focused tab.
A background badge check does neither. Earlier servers still show **Sent**.

While the chat is open, a short-lived signal tells each party when the other
is typing. The visitor sees who is composing a reply (shop team or AI).
The signal carries no draft content. Typing before the first message does not
create a visitor session. The initial local greeting has a separate animation.

Since 1.59.2 a reply never appears in the same instant as the visitor's click: it waits
behind typing dots until at least 500 ms after the message was sent, and several
replies come one after another. A slower reply does not wait. With
`prefers-reduced-motion` the wait stays and nothing moves.

Since 1.57.0, on a compatible server, a video call invite from the shop shows
as a card with a **Join the call** button. A ringing invite shows **Call**
instead, and the seller is notified. An expired invite says so and has no button.

If the shop allows attachments, visitors can send one PDF, TXT, JPEG or PNG
up to 10 MiB per message. Attachments go to staff by default. AI can read
the text of eligible PDFs and TXT files only when the shop enables that
option. The panel names the recipients before sending. Images always go
to staff only. Cancelling an upload stops the browser request and keeps the
draft. A file already accepted by the server can still appear in the thread.
The visitor downloads their own file through the authenticated chat session.

The chat can also speak first with a **proactive message**. It has two looks:

- **First message**: a short bubble above the chat button. It leaves after
  12 seconds. A click opens the chat with that text as the greeting.
- **Question with ready answers**: a card with the shop's name, the question and
  up to two answers. You get it by adding `replies`. It stays until the visitor
  closes it. A click on an answer opens the chat with the answer in the text
  field. Nothing is sent until the visitor presses Send.

The panel always opens with the privacy notice as its first message. The
greeting, or the text of the clicked message, comes right after it.

Since 1.60.1 a visitor without a conversation sees up to four **suggestions** as
buttons under the greeting. The shop sets them in the Bitsnap dashboard, next to
the greeting. A click sends the text at once, and the buttons disappear after the
first message. They do not show after a click on a proactive message.

Both looks start with **typing dots for about 1 second**, then the text (and the
answers) replace them. The panel does the same with its greeting the first time
it opens in a tab, unless the visitor already has a conversation or has just
clicked the message. With `prefers-reduced-motion` the text appears at once.
Screen readers announce the text, not the dots.

The shop receives only what the visitor sends, not the question they saw. Write
answers that make sense alone: "I'd like to exchange a size", not "Yes".

### HTML

```html
<script src="https://bitsnap.pl/embed/v1/bitsnap-chat.js" data-project="pk_…" async></script>

<script type="application/json" data-bitsnap-chat-messages>
[
  {
    "id": "size-help",
    "text": "Not sure which size to pick?",
    "when": { "page": "/products/**", "element": "#sizes" },
    "replies": ["I'm between two sizes", "I'd like to exchange a size"]
  },
  { "id": "delivery", "text": "Questions about delivery? Ask us.", "when": { "page": "/cart", "delay": 8000 } }
]
</script>
```

The block is read once, when the chat starts. Invalid JSON is ignored. Script
attributes: `data-project`, `data-locale="pl|en"`,
`data-position="bottom-left|bottom-right"`, `data-offset-bottom` (pixels).

### Message fields

| Field | Meaning |
| --- | --- |
| `id` | Required. A stable name, used by `frequency` and the event below |
| `text` | Required. Plain text; markup is shown as typed |
| `when` | Trigger (next table). Without it: 5 seconds after the page opens |
| `frequency` | `session` (default): once per browser tab. `once`: once per browser. `always`: on each trigger |
| `duration` | Milliseconds on screen, counted from the text, `0` = until closed. Default `12000`, or `0` with `replies`. Pointing at the message or focusing it stops the countdown |
| `replies` | Up to two answers; each is cut to 40 characters |
| `avatar` | `https://` address of a picture for this message, instead of the shop's avatar |

### Avatar

The shop's avatar comes from `look.avatarUrl` in the chat config. It appears beside
the bubble, on the card and in the panel header. A message's `avatar` replaces it
for that message only. Use a square picture of at least 64 × 64 pixels; it is
cropped to a circle.

Only `https://` addresses are accepted, anything else is ignored. Without an avatar,
or when it does not load, the card and the panel show the shop's initial and the
bubble shows only its text.

### Triggers (`when`)

| Trigger | Fires |
| --- | --- |
| `page: "/products/**"` | On matching paths, after `delay` (default 5000). `*` matches one path segment, `**` any depth. A list is allowed |
| `element: "#sizes"` | When the element was in view for 600 ms, also if it is rendered later |
| `scroll: "50%"` or `1200` | When the visitor scrolls that deep (percent of the page, or pixels) |
| `event: "shop:payment-failed"` | On that `window` event. The text always comes from the message; the event's `detail` is never read |
| `showMessage(…)` | At once, from your code |

`page` and `delay` combine with every trigger; with one, `delay` counts from the
moment it fired. Use one of `element`, `scroll`, `event` per message.
Navigation inside a single-page app is followed through the browser's
Navigation API. Browsers without it notice only back and forward, so there use
an event or `showMessage` after a route change.

### When a message stays hidden

Automatic messages do not appear when the chat is open, a reply is unread, the
visitor already has a conversation, they closed a message with × or Escape in the
last 7 days, or another automatic message was shown in the same tab. While a
consent banner or a dialog is open, or the tab is in the background, the message
waits. `showMessage` skips the frequency, 7-day and waiting rules, but it still
does nothing when the chat is open or a reply is unread.

### JavaScript API

```html
<script>
  // Safe before and after the chat script loads.
  window.BitsnapChatQueue ||= [];
  BitsnapChatQueue.push(["showMessage", { text: "Payment failed? We can help." }]);
  BitsnapChatQueue.push((chat) => chat.open({ draft: "I have a question about order " }));
</script>
```

After the script loads, `window.BitsnapChat` has:

- `open({ message?, draft? })`: `message` replaces the greeting on this page
  view, `draft` fills an empty text field. Neither is sent to the shop.
- `close()`, `toggle()`, `version`.
- `showMessage({ text, id?, duration?, replies?, avatar? })`: resolves to `true` when shown.
- `addMessage(message)`: registers a message with its trigger; returns a
  function that removes it.
- `dismissMessage()`: hides the visible message, without the 7-day pause.

### React

```tsx
"use client";

import { BitsnapLiveChat, LiveChatMessage, useLiveChat } from "bitsnap-react/live-chat";

export function ShopChat() {
  return <BitsnapLiveChat projectKey="pk_…" locale="en" />;
}

export function ProductPage() {
  const { open, showMessage } = useLiveChat();
  return (
    <>
      <LiveChatMessage
        id="size-help"
        text="Not sure which size to pick?"
        when={{ element: "#sizes" }}
        replies={["I'm between two sizes", "I'd like to exchange a size"]}
      />
      <button onClick={() => open({ draft: "Is this in stock?" })}>Ask us</button>
    </>
  );
}
```

- `<BitsnapLiveChat>` props: `projectKey`, `locale`, `position`, `offsetBottom`,
  `scriptUrl`, `nonce`. It adds the script once per page and is not needed when the
  snippet is already in the HTML. The props are read at that moment. The chat stays
  after the component unmounts.
- `<LiveChatMessage>` takes the message fields above. The message is active while the
  component is mounted.
- `useLiveChat()` returns `open`, `close`, `toggle`, `showMessage` and
  `dismissMessage`. Calls before the script loads wait for it; their promises stay
  pending if it never loads (for example, blocked by an extension).

All three render nothing on the server.

### Event for your analytics

```js
window.addEventListener("bitsnap:chat:message", (event) => {
  const { id, action } = event.detail; // action: "shown" | "opened" | "dismissed"
});
```

`shown` fires when the dots appear. The event carries no text, and messages send nothing to Bitsnap. A message that leaves
after its `duration` fires no event.

### CSP and storage

Allow `https://bitsnap.pl` in `script-src`. With a nonce policy put the nonce on
the script tag (or the `nonce` prop); the chat passes it to its other scripts and
its styles. An avatar needs its host in `img-src`. `bitsnap-chat-message.js` is requested only when the page has a message.

| Key | Storage | Content |
| --- | --- | --- |
| `bitsnap-chat:<projectKey>` | `localStorage` | The visitor's conversation (existing) |
| `bitsnap-chat:<projectKey>:dismissed` | `localStorage` | Time of the last × or Escape |
| `bitsnap-chat:<projectKey>:once` | `localStorage` | Ids of the shown `once` messages |
| `bitsnap-chat:<projectKey>:shown` | `sessionStorage` | Id of the message shown in this tab |
| `bitsnap-chat:<projectKey>:greeted` | `sessionStorage` | `1` after the panel greeted in this tab |

When the browser blocks storage, the chat keeps these in memory for the page view.

## Contact form

Since 1.24.0, import this standalone module from `bitsnap-react/contact`.
It needs only a public project ID; never pass an API key. Seller settings supply
the enabled fields, topics, consent and confirmation copy.

```tsx
import { ContactForm } from "bitsnap-react/contact";

// Inline: full-width fields, inheriting your website's font.
<ContactForm projectID="PROJECT_ID" locale="pl" />

// Modal: a real button opens an accessible, focus-trapped dialog.
<ContactForm projectID="PROJECT_ID" mode="modal"
  trigger={<button type="button">Ask about this product</button>}
  product={{ id: "PRODUCT_ID", name: "My course" }} />

// Floating launcher, positioned above the lower edge of the viewport.
<ContactForm projectID="PROJECT_ID" mode="floating"
  launcher={{ label: "Contact us", position: "bottom-right" }} />
```

| Prop | Type / behavior |
| --- | --- |
| `projectID` | Required public project ID |
| `host` | Backend origin; defaults to `https://bitsnap.pl` |
| `mode` | `inline` (default), `modal`, `floating` |
| `open`, `onOpenChange` | Controlled dialog state and change callback |
| `trigger` | React element used as dialog trigger; use a real button |
| `launcher` | Optional `label`, `position`: `bottom-right` or `bottom-left` |
| `product` | `{ id, name? }`, read-only context when the seller allows it |
| `prefill` | Initial `name`, `email`, `orderNumber`, `topic` |
| `fields` | Boolean map; `false` hides only optional, enabled seller fields |
| `topics` | Subset/reordering of seller topic strings; unknown entries ignored |
| `locale` | Polish or English (`en`/`en-*`); defaults to seller locale |
| `texts` | Partial `ContactTexts` overrides; `title: ""` omits the inline heading when the host supplies one; seller success, consent and promise win |
| `appearance` | Theme, token and slot overrides (below) |
| `onSubmitted` | Called with `{ inquiryId, status: "received" }` |
| `onError` | Called with typed `ContactFailure` (`code`, optional `fields`, `status`, `retryAfter`) |

The seller must add the embedding domain in Bitsnap settings → allowed domains.
A rejected origin shows a neutral visitor message and a developer console warning.
Disabled/unknown forms render nothing and call `onError`. Submission errors keep
entered values and explain that the message was not saved. Retry reuses the same
idempotency key; reset or a newly opened dialog starts another form.

Appearance is scoped to `data-bitsnap-contact`, with no required stylesheet import:

```tsx
<ContactForm projectID="PROJECT_ID" appearance={{
  theme: "auto", // light | dark | auto (system preference)
  tokens: { accent: "#234b35", accentForeground: "#ffffff", radius: "6px" },
  elements: { button: { className: "my-button", style: { fontWeight: 600 } } }
}} />
```

Tokens: `background`, `foreground`, `mutedForeground`, `border`, `accent`,
`accentForeground`, `error`, `radius`. Each slot accepts `className` and `style`:
`root`, `field`, `label`, `input`, `textarea`, `select`, `consent`, `button`,
`promise`, `product`, `success`, `error`, `launcher`, `dialog`. Target slots through
`data-bitsnap-contact-slot`. Dialog styling is applied inside its portal too.

For custom UI, `useContactForm({ projectID, ... })` exposes `config`, `values`,
`errors`, `error`, `status`, `captcha`, `setValue`, `submit`, `reset`. Status is `idle`,
`loading`, `ready`, `submitting`, `success`, `error` or `unavailable`. Show the
security check inside the form (since 1.52.0); it fills `captchaToken` itself:

```tsx
import { FormCaptcha, useContactForm } from "bitsnap-react/contact";

const form = useContactForm({ projectID: "PROJECT_ID", locale: "en" });
// …your fields, bound to form.values and form.setValue…
{form.captcha && <FormCaptcha {...form.captcha} theme="light" />}
```

The injectable `fetch` option supports testing both the hook and REST client.

## Newsletter

Since 1.52.0, `bitsnap-react/newsletter` runs a newsletter form that you draw
yourself, on any domain of the shop. Bitsnap shows the consent, sends the
confirmation e-mail, stores the evidence and handles the unsubscribe. The person
joins only after they click the link in the e-mail.

Before the first use, in Bitsnap settings: add every domain the form is on to the
allowed domains (`www` separately), and fill in the shop's legal name and privacy
policy URL (the consent names both).

```tsx
import { FormCaptcha, useNewsletterForm } from "bitsnap-react/newsletter";

export function Newsletter() {
  const form = useNewsletterForm({ projectID: "PROJECT_ID", language: "en", list: "waitlist-en" });
  if (form.status === "unavailable") return null;
  if (form.status === "success") return <p role="status">Check your inbox and confirm the sign-up.</p>;
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void form.submit(); }}>
      <label>
        E-mail
        <input type="email" autoComplete="email" value={form.values.email}
          aria-invalid={!!form.errors.email}
          onChange={(event) => form.setValue("email", event.target.value)} />
      </label>
      {form.consent && (
        <label>
          <input type="checkbox" checked={form.values.consent} aria-invalid={!!form.errors.consent}
            onChange={(event) => form.setValue("consent", event.target.checked)} />
          {form.consent.text} <a href={form.consent.privacyUrl}>Privacy policy</a>
        </label>
      )}
      {form.captcha && <FormCaptcha {...form.captcha} theme="light" />}
      {form.error && <p role="alert">{form.error.code}</p>}
      <button disabled={form.status === "loading" || form.status === "submitting"}>Sign up</button>
    </form>
  );
}
```

| Option | Type / behavior |
| --- | --- |
| `projectID` | Required public project ID |
| `language` | `pl` (default) or `en`: the consent, the e-mails and the security check |
| `list` | Also joins this list. The list must exist in Bitsnap: a group with the key `newsletter:<list>` |
| `host` | Backend origin; defaults to `https://bitsnap.pl` |
| `onAccepted` | The confirmation e-mail is on its way |
| `onError` | Called with typed `NewsletterFailure` (`code`, optional `fields`, `status`, `retryAfter`) |

- **Show `consent.text` word for word** next to an unticked checkbox, and link
  `consent.privacyUrl`. Your own wording is not the consent that Bitsnap stores.
- **Status**: `loading`, `ready`, `verifying`, `submitting`, `success`, `error`,
  `unavailable`. In `verifying` the form waits for the security check and is sent as
  soon as it passes; an edit cancels the send.
- **`captcha` is null until the visitor uses the form**, so nothing from the
  security check loads with the page. It needs a height of about 150 px; style it
  with `className`.
- **The answer is the same for a new and a known address.** Say "check your
  inbox", never "you are signed up".
- **Error codes**: `invalid` (see `errors`), `origin_not_allowed`, `not_found` (no
  such project, or no legal name or privacy URL), `consent_version_mismatch` (the
  new text is already loaded and unticked: ask again), `captcha_failed`,
  `captcha_required`, `captcha_unavailable`, `rate_limited`, `unavailable`,
  `network`. Values stay in the form.

`useNewsletterUnsubscribe({ projectID, language, onUnsubscribed })` is the same
hook with one value, `email`. It withdraws the newsletter and all other marketing
e-mail of the shop. The answer does not say whether the address was on a list.

Without React, use `getNewsletterForm`, `subscribeToNewsletter` and
`unsubscribeFromNewsletter`.

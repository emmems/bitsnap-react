import { getLocale } from "../components/checkout/locale";
import { pickLocaleTable, type LocaleTables } from "../lib/texts";

/** Panel strings that are not part of the returns views. */
export type PanelTexts = {
  returnsNavLabel: string;
  loyaltyNavLabel: string;
  openCourse: string;
  libraryNavLabel: string;
  messagesNavLabel: string;
  ordersNavLabel: string;
  accountNavLabel: string;
  navigationLabel: string;
  logout: string;
  profileHeading: string;
  emailLabel: string;
  noData: string;
  /** E-mail change (global panel only). */
  emailChangeAction: string;
  emailChangeActionLabel: string;
  emailChangeHeading: string;
  emailChangeStepEmail: string;
  emailChangeCurrent: string;
  emailChangeNewLabel: string;
  emailChangeHint: string;
  emailChangeWhatMoves: string;
  emailChangeConfirm: string;
  emailChangeConfirming: string;
  emailChangeCancel: string;
  /** Placeholder `{email}`. */
  emailChangeDone: string;
  /** Placeholder `{email}`. The address changed, but this device must sign in again. */
  emailChangeDoneSignIn: string;
  emailChangeSignIn: string;
  emailChangeSignInAgain: string;
  /** The server wants a sign-in with the code (`EMAIL_CODE_REQUIRED`): what to do, why, and the button. */
  emailCodeRequired: string;
  emailCodeRequiredWhy: string;
  emailCodeRequiredAction: string;
  /** Shop panel; placeholder `{link}` is the global panel's host name. */
  emailChangeShopNote: string;
  languageLabel: string;
  polishLanguage: string;
  englishLanguage: string;
  plansHeading: string;
  plansUnavailable: string;
  notificationsHeading: string;
  notificationsUnavailable: string;
  ordersHeading: string;
  ordersDescription: string;
  ordersEmpty: string;
  ordersError: string;
  retry: string;
  orderLabel: string;
  customerLabel: string;
  dateLabel: string;
  ordersEnd: string;
  previousPage: string;
  nextPage: string;
  paginationLabel: string;
  statusDraft: string;
  statusUnpaid: string;
  statusPaid: string;
  statusOverdue: string;
  statusCancelled: string;
  statusCompleted: string;
  statusProcessing: string;
  statusRefunded: string;
  statusCreated: string;
  statusSent: string;
  statusIssue: string;
  statusReturned: string;
  descriptionShowMore: string;
  descriptionShowLess: string;
  descriptionLoading: string;
  ordersTitle: string;
  ordersCountOne: string;
  ordersCountFew: string;
  ordersCountMany: string;
  ordersLoading: string;
  ordersEmptyTitle: string;
  ordersEmptyText: string;
  ordersEmptyAction: string;
  ordersEmptyShopTitle: string;
  ordersEmptyShopText: string;
  ordersShowAll: string;
  shopFilterLabel: string;
  shopFilterAll: string;
  shopUnknown: string;
  ordersShowMore: string;
  ordersLoadingMore: string;
  ordersMoreError: string;
  ordersLoadedMore: string;
  orderNumber: string;
  orderFromDate: string;
  orderFor: string;
  orderLegacyNote: string;
  orderBack: string;
  orderBackToList: string;
  orderItems: string;
  orderQuantityPrice: string;
  orderTotal: string;
  orderInvoice: string;
  orderTimeline: string;
  orderTimelineAll: string;
  orderTimelineLess: string;
  orderDelivery: string;
  orderTracking: string;
  orderTrackingMany: string;
  /** `{carrier}` */
  orderTrackWith: string;
  /** `{parcel}` (the end of its number, as in the e-mails), `{carrier}`: one of several parcels. */
  orderTrackParcel: string;
  /** `{number}` */
  orderCopyTracking: string;
  /** `{number}` */
  orderCopied: string;
  orderCopyFailed: string;
  orderYourData: string;
  orderDataHidden: string;
  orderShowData: string;
  orderHideData: string;
  orderHelp: string;
  orderComments: string;
  orderSellerLabel: string;
  orderSystemAuthor: string;
  orderUnavailableTitle: string;
  orderUnavailableText: string;
  orderNotFoundText: string;
  orderErrorTitle: string;
  orderErrorText: string;
  orderLoading: string;
  orderMaskedNote: string;
  orderVerify: string;
  orderVerifyText: string;
  orderVerifyEmailLabel: string;
  orderVerifyCancel: string;
  orderVerifyConfirm: string;
  orderVerifyFailed: string;
  orderLegacyTitle: string;
  returnsTitle: string;
  returnsTabsLabel: string;
  returnsTabOrders: string;
  returnsTabMine: string;
  returnsHowTitle: string;
  returnsStep1: string;
  returnsStep2: string;
  returnsStep3: string;
  returnsEmptyTitle: string;
  returnsRule: string;
  returnsEmptyAction: string;
  returnsMineEmptyText: string;
  returnsLinesOne: string;
  returnsLinesFew: string;
  returnsLinesMany: string;
  returnsUnavailableTitle: string;
  loyaltyHeading: string;
  loyaltyAvailablePoints: string;
  loyaltyPendingPoints: string;
  loyaltyClubsHeading: string;
  loyaltyQrHeading: string;
  loyaltyQrHint: string;
  loyaltyHistoryHeading: string;
  loyaltyHistoryEmpty: string;
  loyaltyUnavailable: string;
  loyaltyError: string;
};

const PANEL_TEXT_TABLES: LocaleTables<keyof PanelTexts> = {
  pl: {
    "returnsNavLabel": "Zwroty",
    "loyaltyNavLabel": "Lojalność",
    "openCourse": "Otwórz kurs",
    "libraryNavLabel": "Biblioteka",
    "messagesNavLabel": "Wiadomości",
    "ordersNavLabel": "Zamówienia",
    "accountNavLabel": "Konto",
    "navigationLabel": "Panel klienta",
    "logout": "Wyloguj się",
    "profileHeading": "Profil",
    "emailLabel": "E-mail",
    "noData": "Brak danych",
    "emailChangeAction": "Zmień",
    "emailChangeActionLabel": "Zmień adres e-mail",
    "emailChangeHeading": "Zmień adres e-mail",
    "emailChangeStepEmail": "Krok 1 z 2: podaj nowy adres e-mail.",
    "emailChangeCurrent": "Obecny adres",
    "emailChangeNewLabel": "Nowy adres e-mail",
    "emailChangeHint": "Wyślemy na niego 6-cyfrowy kod. Dopóki go nie wpiszesz, nic się nie zmieni.",
    "emailChangeWhatMoves": "Dostępy, kursy i biblioteka przejdą na nowy adres. Zamówienia i faktury wystawione wcześniej zostają na starym adresie. Po zmianie zalogujesz się tylko nowym adresem, a stary dostanie powiadomienie.",
    "emailChangeConfirm": "Potwierdź zmianę",
    "emailChangeConfirming": "Zmieniamy adres…",
    "emailChangeCancel": "Anuluj",
    "emailChangeDone": "Adres zmieniony. Zalogowaliśmy Cię adresem {email}. Panele pojedynczych sklepów poproszą o ponowne logowanie.",
    "emailChangeDoneSignIn": "Adres zmieniony na {email}. Zaloguj się nowym adresem.",
    "emailChangeSignIn": "Zaloguj się",
    "emailChangeSignInAgain": "Zaloguj się ponownie",
    "emailCodeRequired": "Zaloguj się kodem z maila, żeby to zrobić.",
    "emailCodeRequiredWhy": "To urządzenie jest zalogowane przez połączone konto. Kod potwierdzi, że skrzynka e-mail należy do Ciebie.",
    "emailCodeRequiredAction": "Wyloguj i użyj kodu z maila",
    "emailChangeShopNote": "Adres zmienisz na koncie Bitsnap: {link}",
    "languageLabel": "Język",
    "polishLanguage": "Polski",
    "englishLanguage": "English",
    "plansHeading": "Plany",
    "plansUnavailable": "Plany nie są obecnie dostępne w panelu.",
    "notificationsHeading": "Powiadomienia",
    "notificationsUnavailable": "Ustawienia powiadomień nie są obecnie dostępne w panelu.",
    "ordersHeading": "Historia zamówień",
    "ordersDescription": "Twoje zamówienia",
    "ordersEmpty": "Brak zamówień.",
    "ordersError": "Nie udało się pobrać zamówień.",
    "retry": "Spróbuj ponownie",
    "orderLabel": "Zamówienie",
    "customerLabel": "Klient",
    "dateLabel": "Data",
    "ordersEnd": "To już wszystkie Twoje zamówienia.",
    "previousPage": "Poprzednia strona",
    "nextPage": "Następna strona",
    "paginationLabel": "Strony zamówień",
    "statusDraft": "Szkic",
    "statusUnpaid": "Nieopłacone",
    "statusPaid": "Opłacone",
    "statusOverdue": "Zaległe",
    "statusCancelled": "Anulowane",
    "statusCompleted": "Zakończone",
    "statusProcessing": "Przetwarzane",
    "statusRefunded": "Zwrócone",
    "statusCreated": "Utworzone",
    "statusSent": "Wysłane",
    "statusIssue": "Wymaga uwagi",
    "statusReturned": "Zwrócone",
    "descriptionShowMore": "Pokaż więcej",
    "descriptionShowLess": "Pokaż mniej",
    "descriptionLoading": "Wczytywanie opisu",
    "ordersTitle": "Zamówienia",
    "ordersCountOne": "{count} zamówienie",
    "ordersCountFew": "{count} zamówienia",
    "ordersCountMany": "{count} zamówień",
    "ordersLoading": "Wczytywanie zamówień",
    "ordersEmptyTitle": "Nie masz jeszcze zamówień",
    "ordersEmptyText": "Gdy coś kupisz, zamówienie pojawi się tutaj.",
    "ordersEmptyAction": "Przejdź do biblioteki",
    "ordersEmptyShopTitle": "Brak zamówień w tym sklepie",
    "ordersEmptyShopText": "Wybierz inny sklep albo zobacz wszystkie swoje zamówienia.",
    "ordersShowAll": "Pokaż wszystkie",
    "shopFilterLabel": "Filtr sklepu",
    "shopFilterAll": "Wszystkie",
    "shopUnknown": "Sklep",
    "ordersShowMore": "Pokaż więcej",
    "ordersLoadingMore": "Ładowanie…",
    "ordersMoreError": "Nie udało się wczytać kolejnych zamówień.",
    "ordersLoadedMore": "Wczytano kolejne zamówienia: {count}.",
    "orderNumber": "Zamówienie {ref}",
    "orderFromDate": "Zamówienie z {date}",
    "orderFor": "Dla: {name}",
    "orderLegacyNote": "Szczegóły niedostępne dla starszych zamówień",
    "orderBack": "Zamówienia",
    "orderBackToList": "Wróć do zamówień",
    "orderItems": "Produkty",
    "orderQuantityPrice": "{quantity} × {price}",
    "orderTotal": "Razem",
    "orderInvoice": "Pobierz fakturę",
    "orderTimeline": "Historia",
    "orderTimelineAll": "Pokaż całą historię",
    "orderTimelineLess": "Pokaż mniej",
    "orderDelivery": "Dostawa",
    "orderTracking": "Numer przesyłki",
    "orderTrackingMany": "Numery przesyłek",
    "orderTrackWith": "Śledź paczkę · {carrier}",
    "orderTrackParcel": "Śledź paczkę {parcel} · {carrier}",
    "orderCopyTracking": "Kopiuj numer przesyłki {number}",
    "orderCopied": "Skopiowano numer {number}",
    "orderCopyFailed": "Nie udało się skopiować numeru. Zaznacz go i skopiuj ręcznie.",
    "orderYourData": "Twoje dane",
    "orderDataHidden": "Adres i telefon ukryte",
    "orderShowData": "Pokaż dane",
    "orderHideData": "Ukryj dane",
    "orderHelp": "Pomoc",
    "orderComments": "Komentarze do zamówienia",
    "orderSellerLabel": "Sprzedawca",
    "orderSystemAuthor": "System",
    "orderUnavailableTitle": "Nie możemy otworzyć tego zamówienia",
    "orderUnavailableText": "To starsze zamówienie. Szczegóły nie są dostępne w panelu. Napisz do sprzedawcy, jeśli potrzebujesz pomocy.",
    "orderNotFoundText": "Nie znaleźliśmy zamówienia o tym numerze.",
    "orderErrorTitle": "Nie udało się pobrać zamówienia.",
    "orderErrorText": "Sprawdź połączenie i spróbuj jeszcze raz.",
    "orderLoading": "Wczytywanie zamówienia",
    "orderMaskedNote": "Część danych jest ukryta. Potwierdź adres e-mail, aby je zobaczyć.",
    "orderVerify": "Potwierdź e-mail",
    "orderVerifyText": "Podaj adres e-mail użyty przy składaniu zamówienia.",
    "orderVerifyEmailLabel": "Adres e-mail",
    "orderVerifyCancel": "Anuluj",
    "orderVerifyConfirm": "Potwierdź",
    "orderVerifyFailed": "Ten adres e-mail nie pasuje do zamówienia. Sprawdź go i spróbuj ponownie.",
    "orderLegacyTitle": "Starsze zamówienie",
    "returnsTitle": "Zwroty",
    "returnsTabsLabel": "Widok zwrotów",
    "returnsTabOrders": "Do zwrotu",
    "returnsTabMine": "Moje zwroty",
    "returnsHowTitle": "Jak to działa:",
    "returnsStep1": "Wybierz produkt",
    "returnsStep2": "Podaj powód",
    "returnsStep3": "Potwierdź",
    "returnsEmptyTitle": "Nie ma tu jeszcze nic do zwrotu",
    "returnsRule": "Zwrot można zgłosić w terminie i na zasadach ustalonych przez sprzedawcę.",
    "returnsEmptyAction": "Zobacz zamówienia",
    "returnsMineEmptyText": "Gdy zgłosisz zwrot, zobaczysz tu jego status.",
    "returnsLinesOne": "{count} produkt do zwrotu",
    "returnsLinesFew": "{count} produkty do zwrotu",
    "returnsLinesMany": "{count} produktów do zwrotu",
    "returnsUnavailableTitle": "Nie udało się otworzyć zwrotów",
    "loyaltyHeading": "Program lojalnościowy",
    "loyaltyAvailablePoints": "Dostępne punkty",
    "loyaltyPendingPoints": "Oczekujące",
    "loyaltyClubsHeading": "Twoje kluby",
    "loyaltyQrHeading": "Karta klienta (QR)",
    "loyaltyQrHint": "Pokaż kod przy kasie — odświeża się automatycznie co 3 minuty.",
    "loyaltyHistoryHeading": "Historia punktów",
    "loyaltyHistoryEmpty": "Brak operacji punktowych.",
    "loyaltyUnavailable": "Ten sklep nie ma obecnie włączonego programu lojalnościowego.",
    "loyaltyError": "Nie udało się pobrać danych programu lojalnościowego."
  },
  en: {
    "returnsNavLabel": "Returns",
    "loyaltyNavLabel": "Loyalty",
    "openCourse": "Open the course",
    "libraryNavLabel": "Library",
    "messagesNavLabel": "Messages",
    "ordersNavLabel": "Orders",
    "accountNavLabel": "Account",
    "navigationLabel": "Customer panel",
    "logout": "Log out",
    "profileHeading": "Profile",
    "emailLabel": "Email",
    "noData": "No data",
    "emailChangeAction": "Change",
    "emailChangeActionLabel": "Change email address",
    "emailChangeHeading": "Change your email address",
    "emailChangeStepEmail": "Step 1 of 2: enter your new email address.",
    "emailChangeCurrent": "Current address",
    "emailChangeNewLabel": "New email address",
    "emailChangeHint": "We will send a 6-digit code to it. Nothing changes until you enter it.",
    "emailChangeWhatMoves": "Access, courses and your library move to the new address. Orders and invoices issued before stay with the old address. After the change you sign in only with the new address, and the old one gets a notice.",
    "emailChangeConfirm": "Confirm the change",
    "emailChangeConfirming": "Changing the address…",
    "emailChangeCancel": "Cancel",
    "emailChangeDone": "Address changed. You are now signed in as {email}. Single-shop panels will ask you to sign in again.",
    "emailChangeDoneSignIn": "Address changed to {email}. Sign in with the new address.",
    "emailChangeSignIn": "Sign in",
    "emailChangeSignInAgain": "Sign in again",
    "emailCodeRequired": "Sign in with a code from your e-mail to do this.",
    "emailCodeRequiredWhy": "This device is signed in through a connected account. The code confirms that the mailbox is yours.",
    "emailCodeRequiredAction": "Sign out and use an e-mail code",
    "emailChangeShopNote": "You can change the address in your Bitsnap account: {link}",
    "languageLabel": "Language",
    "polishLanguage": "Polski",
    "englishLanguage": "English",
    "plansHeading": "Plans",
    "plansUnavailable": "Plans are currently unavailable in the panel.",
    "notificationsHeading": "Notifications",
    "notificationsUnavailable": "Notification settings are currently unavailable in the panel.",
    "ordersHeading": "Order history",
    "ordersDescription": "Your orders",
    "ordersEmpty": "No orders yet.",
    "ordersError": "Could not load your orders.",
    "retry": "Try again",
    "orderLabel": "Order",
    "customerLabel": "Customer",
    "dateLabel": "Date",
    "ordersEnd": "You’ve reached the end of your orders.",
    "previousPage": "Previous page",
    "nextPage": "Next page",
    "paginationLabel": "Order pages",
    "statusDraft": "Draft",
    "statusUnpaid": "Unpaid",
    "statusPaid": "Paid",
    "statusOverdue": "Overdue",
    "statusCancelled": "Cancelled",
    "statusCompleted": "Completed",
    "statusProcessing": "Processing",
    "statusRefunded": "Refunded",
    "statusCreated": "Created",
    "statusSent": "Shipped",
    "statusIssue": "Needs attention",
    "statusReturned": "Returned",
    "descriptionShowMore": "Show more",
    "descriptionShowLess": "Show less",
    "descriptionLoading": "Loading the description",
    "ordersTitle": "Orders",
    "ordersCountOne": "{count} order",
    "ordersCountFew": "{count} orders",
    "ordersCountMany": "{count} orders",
    "ordersLoading": "Loading your orders",
    "ordersEmptyTitle": "You have no orders yet",
    "ordersEmptyText": "When you buy something, the order will appear here.",
    "ordersEmptyAction": "Go to the library",
    "ordersEmptyShopTitle": "No orders in this shop",
    "ordersEmptyShopText": "Choose another shop or view all your orders.",
    "ordersShowAll": "Show all",
    "shopFilterLabel": "Filter by shop",
    "shopFilterAll": "All",
    "shopUnknown": "Shop",
    "ordersShowMore": "Show more",
    "ordersLoadingMore": "Loading…",
    "ordersMoreError": "Could not load more orders.",
    "ordersLoadedMore": "Loaded more orders: {count}.",
    "orderNumber": "Order {ref}",
    "orderFromDate": "Order of {date}",
    "orderFor": "For: {name}",
    "orderLegacyNote": "Details are not available for older orders",
    "orderBack": "Orders",
    "orderBackToList": "Back to orders",
    "orderItems": "Products",
    "orderQuantityPrice": "{quantity} × {price}",
    "orderTotal": "Total",
    "orderInvoice": "Download the invoice",
    "orderTimeline": "History",
    "orderTimelineAll": "Show the full history",
    "orderTimelineLess": "Show less",
    "orderDelivery": "Delivery",
    "orderTracking": "Tracking number",
    "orderTrackingMany": "Tracking numbers",
    "orderTrackWith": "Track parcel · {carrier}",
    "orderTrackParcel": "Track parcel {parcel} · {carrier}",
    "orderCopyTracking": "Copy tracking number {number}",
    "orderCopied": "Copied number {number}",
    "orderCopyFailed": "The number couldn't be copied. Select it and copy it yourself.",
    "orderYourData": "Your details",
    "orderDataHidden": "Address and phone hidden",
    "orderShowData": "Show details",
    "orderHideData": "Hide details",
    "orderHelp": "Help",
    "orderComments": "Order comments",
    "orderSellerLabel": "Seller",
    "orderSystemAuthor": "System",
    "orderUnavailableTitle": "We can’t open this order",
    "orderUnavailableText": "This is an older order. Its details are not available in the panel. Contact the seller if you need help.",
    "orderNotFoundText": "We couldn’t find an order with this number.",
    "orderErrorTitle": "Could not load the order.",
    "orderErrorText": "Check your connection and try again.",
    "orderLoading": "Loading the order",
    "orderMaskedNote": "Some details are hidden. Confirm your e-mail address to see them.",
    "orderVerify": "Confirm your e-mail",
    "orderVerifyText": "Enter the e-mail address you used for the order.",
    "orderVerifyEmailLabel": "E-mail address",
    "orderVerifyCancel": "Cancel",
    "orderVerifyConfirm": "Confirm",
    "orderVerifyFailed": "This e-mail address doesn’t match the order. Check it and try again.",
    "orderLegacyTitle": "Older order",
    "returnsTitle": "Returns",
    "returnsTabsLabel": "Returns view",
    "returnsTabOrders": "To return",
    "returnsTabMine": "My returns",
    "returnsHowTitle": "How it works:",
    "returnsStep1": "Choose a product",
    "returnsStep2": "Give a reason",
    "returnsStep3": "Confirm",
    "returnsEmptyTitle": "Nothing to return yet",
    "returnsRule": "You can request a return within the time and on the terms set by the seller.",
    "returnsEmptyAction": "See your orders",
    "returnsMineEmptyText": "When you request a return, you will see its status here.",
    "returnsLinesOne": "{count} product to return",
    "returnsLinesFew": "{count} products to return",
    "returnsLinesMany": "{count} products to return",
    "returnsUnavailableTitle": "Could not open returns",
    "loyaltyHeading": "Loyalty programme",
    "loyaltyAvailablePoints": "Available points",
    "loyaltyPendingPoints": "Pending",
    "loyaltyClubsHeading": "Your clubs",
    "loyaltyQrHeading": "Customer card (QR)",
    "loyaltyQrHint": "Show this code at checkout — it refreshes automatically every 3 minutes.",
    "loyaltyHistoryHeading": "Points history",
    "loyaltyHistoryEmpty": "No point transactions yet.",
    "loyaltyUnavailable": "This shop does not currently have a loyalty programme enabled.",
    "loyaltyError": "Could not load loyalty programme data."
  },
};

/** Panel strings for the library locale (`setLocale`), Polish by default. */
export function getPanelTexts(locale: string = getLocale()): PanelTexts {
  return pickLocaleTable(PANEL_TEXT_TABLES, locale);
}

const ORDER_STATUS_TEXT_KEYS: Record<string, keyof PanelTexts> = {
  draft: "statusDraft",
  created: "statusCreated",
  unpaid: "statusUnpaid",
  paid: "statusPaid",
  overdue: "statusOverdue",
  cancelled: "statusCancelled",
  canceled: "statusCancelled",
  completed: "statusCompleted",
  processing: "statusProcessing",
  refunded: "statusRefunded",
  sent: "statusSent",
  issue: "statusIssue",
  returned: "statusReturned",
};

/** Label of a raw lowercase order status code, `undefined` for an unknown one. */
export function orderStatusLabel(
  status: string,
  texts: PanelTexts = getPanelTexts(),
): string | undefined {
  const key = ORDER_STATUS_TEXT_KEYS[status.trim().toLowerCase()];
  return key == null ? undefined : texts[key];
}

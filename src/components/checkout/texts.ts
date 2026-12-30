import {
  lookupText,
  resolveTexts,
  type LocaleTables,
} from "@/src/lib/texts";

/**
 * Every string the checkout renders. Pass a partial object through the
 * `texts` prop of `BitsnapCheckout` to override any of them, whatever the
 * locale.
 */
export type CheckoutTexts = {
  /** Drawer title. */
  cart: string;
  /** Shown when the cart has no products. */
  emptyCart: string;
  /** Button in the empty cart that closes it. */
  continueShopping: string;
  /** Label next to the total price. */
  total: string;
  /** Delivery note next to the total price. */
  delivery: string;
  /** Country selector placeholder. */
  chooseCountry: string;
  /** Checkout button label (plain, no amount: the total row above it carries the number). */
  nextStep: string;
  /** Divider between the express payment buttons and the country and payment options. */
  orDivider: string;
  /** Error shown when some products are out of stock. */
  unavailableProducts: string;
  /** On a cart line the shop did not return (also its name when none is known). */
  unavailableProduct: string;
  /** Error shown when the checkout fails and the server gave no reason. */
  checkoutFailed: string;
  /** Error shown when the shop has no payment gateway connected. */
  noPaymentGateway: string;
  /** Error shown when the payment gateway of the shop is not set up. */
  gatewayNotConfigured: string;
  /** Error shown when delivery of the shop is not set up. */
  shippingNotConfigured: string;
  /** Error shown when the cart mixes subscriptions with one-time products. */
  mixedRecurring: string;
  /** Error shown when the cart currency cannot be paid in. */
  currencyUnsupported: string;
  /**
   * Error shown when a price changed after the product was added. Since 1.31.0
   * the cart shows the new price and `reviewPrices` instead.
   */
  priceChanged: string;
  /** Marker on a line whose price changed while the cart was open; `{was}` and `{now}` are unit prices. */
  priceUpdated: string;
  /** Shown by the checkout button when a price changed: the next click continues. */
  reviewPrices: string;
  /** Note under the express payment buttons while they wait for the cart to be confirmed. */
  walletsUpdating: string;
  /** Error shown when a quantity change or removal could not be saved. */
  updateFailed: string;
  /** Accessible name of the close button of the drawer. */
  close: string;
  /** Remove button of a cart line (also read together with the product name). */
  remove: string;
  /** Accessible name of the quantity control and its input. */
  quantity: string;
  /** Accessible name of the "+" quantity button. */
  increaseQuantity: string;
  /** Accessible name of the "-" quantity button. */
  decreaseQuantity: string;
  /** Accessible name of the cart button when it only shows an icon. */
  openCart: string;
  /** Hidden label of the number of products badge; the number is appended after a colon. */
  cartItemsCount: string;
  /** Label before the lowest price of the last 30 days; the price is appended. */
  lowestPrice30Days: string;
  /** Shown instead of the lowest price when the price has no history. */
  noPriceHistory: string;
  /** Error shown when redirecting to the payment failed. */
  redirectFailed: string;
  /** Error shown when a subscription is added to the cart. */
  subscriptionUnsupported: string;
  /** Country search placeholder. */
  searchCountry: string;
  /** Shown when the country search has no match. */
  noCountriesFound: string;
  /** Hint under the checkout button when no country is chosen. */
  countryRequired: string;
  /** Title of the Apple Pay and Google Pay sheet total. */
  paymentForCart: string;
  /** Coupon label in the Google Pay sheet; the code is appended. */
  coupon: string;
  /** Note under the cart total. */
  extrasCalculatedNext: string;
  /** Note under the cart total when the discounts are already shown in the cart. */
  shippingTaxesNext: string;
  /** The rest of the note when it already says what the delivery costs. */
  discountsTaxesNext: string;
  /** The same when the cart shows the discounts too. */
  taxesNext: string;
  /** Delivery cost in the note; `{price}` is an amount or `deliveryPriceFrom`. */
  deliveryCost: string;
  /** A price that depends on the delivery method, `{price}`. */
  deliveryPriceFrom: string;
  /** The delivery of this cart costs nothing. */
  deliveryFree: string;
  /** How much is missing to the free delivery, `{amount}`. */
  deliveryFreeMissing: string;
  /** The buyer can only collect the order, for `{price}`. */
  deliveryPickup: string;
  /** The buyer can only collect the order, at no cost. */
  deliveryPickupFree: string;
  /** Delivery time; `{days}` is a number or a range, the form follows its last number. */
  deliveryDaysOne: string;
  /** Delivery time, the Polish form for 2 to 4, 22 to 24 and so on. */
  deliveryDaysFew: string;
  /** Delivery time, every other number. */
  deliveryDaysMany: string;
  /** Customer discount line; `{percent}` is its percentage. */
  discountCustomer: string;
  /** Customer discount line when its percentage is not known. */
  discountCustomerNoPercent: string;
  /** Club discount line. */
  discountClub: string;
  /** Club discount line with the club's name, `{name}`. */
  discountClubNamed: string;
  /** Coupon discount line. */
  discountCoupon: string;
  /** Coupon discount line with its code, `{code}`. */
  discountCouponNamed: string;
  /** While the cart asks what its coupon code gives, `{code}`. */
  couponChecking: string;
  /** The coupon code could not be checked, `{code}`. */
  couponUnchecked: string;
  /** The coupon code gives nothing here, `{code}`. */
  couponRefused: string;
  /** The cart is below the minimum of the coupon code, `{code}` and `{amount}`. */
  couponMinimum: string;
  /** The coupon code works for chosen e-mail addresses, `{code}`. */
  couponEmail: string;
  /** The coupon code works for club members, `{code}`. */
  couponClub: string;
  /** What the cart lacks to the minimum of the coupon code, `{amount}`. */
  couponMissing: string;
  /** After `couponMissing`: that amount is without the delivery, and its price counts as well. */
  couponDeliveryCounts: string;
  /** What the cart lacks to the minimum when the price of the delivery is known, `{amount}`. */
  couponMissingWithDelivery: string;
  /** The cart reaches the minimum with the price of the delivery. */
  couponOnlyWith: string;
  couponNotWith: string;
  couponDearerThen: string;
  /** After the missing amount, when it depends on the delivery whether the code is then worth it. */
  couponCanBeDearerThen: string;
  /** In place of the names of deliveries that look the same to the buyer. */
  couponSomeDeliveries: string;
  couponDearerWith: string;
  couponDearerWithSome: string;
  deliveryOrPickup: string;
  deliveryNobody: string;
  deliveryNobodyHere: string;
  deliveryUnchecked: string;
  /** Above the express buttons: they do not use this code (chosen e-mails, club members), `{code}`. */
  couponNotInWallets: string;
  /**
   * The same when both prices are known: `{wallets}` (the names of the buttons) charge `{price}`,
   * the checkout `{withCode}`.
   */
  couponWalletPrices: string;
  /** Label of the total of a cart with a coupon code that takes nothing off. */
  products: string;
  /** After `couponTooLittle`: the code works with a paid delivery, `{code}`. */
  couponDelivery: string;
  /** The coupon code is for chosen products and the cart has others, `{code}`. */
  couponProducts: string;
  /** Read by screen readers when the coupon code works, `{code}` and `{amount}`. */
  couponApplied: string;
  /** Button that checks the coupon code again. */
  couponRetry: string;
  /** Button that puts back the coupon code taken off, `{code}`. */
  couponRestore: string;
  /** Label of the total when a coupon code lowers it. */
  productsAfterDiscount: string;
  /** Under that total: with the price of the delivery, `{amount}`. */
  totalWithDelivery: string;
  /** The same when the delivery can cost more, `{amount}`. */
  totalWithDeliveryFrom: string;
  /** Button that takes the coupon code off the cart, `{code}`. */
  couponRemove: string;
  /** After the buyer took the coupon code off, `{code}`. */
  couponRemoved: string;
  /** After the sentence of a code that takes nothing off, when no other discount applies. */
  couponRegularPrice: string;
  /** The coupon code does not work with a product on sale, `{code}`. */
  couponSale: string;
  /** The coupon code does not work on subscriptions, `{code}`. */
  couponSubscription: string;
  /** With the coupon code the shop could not take the payment, `{code}`. */
  couponTooLow: string;
  /** The coupon code would lower the price below the lowest one the seller takes, `{code}`. */
  couponOwnPrice: string;
  /** The signed-in buyer is in none of the clubs of the coupon code, `{code}`. */
  couponNotMember: string;
  /** Before the next two and `couponDelivery`: why the coupon code does not work yet. */
  couponTooLittle: string;
  /** The coupon code works from this many pieces, `{code}` and `{amount}`. */
  couponFromQuantity: string;
  /** The buyer chooses the price, and the coupon code works from this one, `{code}` and `{amount}`. */
  couponFromPrice: string;
  /** The one product the coupon code does not cover, `{code}` and `{names}`. */
  couponProductNamed: string;
  /** The same for more products. */
  couponProductsNamed: string;
  /** After `couponSale` and `couponSubscription`: what to do, `{names}`. */
  couponRemoveNamed: string;
  /** `{names}` of one product, `{first}`. */
  couponOneName: string;
  /** `{names}` of two products, `{first}` and `{second}`. */
  couponTwoNames: string;
  /** `{names}` of more products, `{first}`, `{second}` and `{count}`. */
  couponMoreNames: string;
  /** With the coupon code the delivery stops being free, and the whole costs `{amount}` more than `{total}`, the price without it. */
  couponDearer: string;
  /** The same when the ways to deliver differ, so only some of them make the order dearer: `{total}` is the price without the code. */
  couponCanBeDearer: string;
  /** Read out: the better discount of a signed-in buyer applies instead of the coupon code, `{code}`. */
  couponLost: string;
  /** The discounts of a signed-in buyer in a sentence: their names `{discounts}` and `{amount}`. */
  discountsSaved: string;
  /** Read by screen readers after a struck discount amount. */
  discountNotApplied: string;
  /** Under the struck discounts: why they do not apply. */
  discountStruckReason: string;
  /** For a buyer who is not signed in, in a shop with customer discounts. */
  customerDiscountSignInHint: string;
  /** By the checkout button when the customer discount applies (no express buttons then). */
  customerDiscountAtCheckout: string;
  /** Above the checkout button of a signed-in buyer with a discount, on a site the checkout does not know them from. */
  confirmEmailNext: string;
  /** Error shown when the products of the cart could not be loaded. */
  loadFailed: string;
  /** Button that loads the cart again. */
  retry: string;
  /** Heading of the payment method choice (shown only when the shop offers paying by hand). */
  paymentMethodLegend: string;
  /** Option that pays through the shop's online gateway. */
  paymentMethodOnline: string;
  /** Hint under the online option. */
  paymentMethodOnlineDescription: string;
  /** Manual option when the seller takes bank transfers only. */
  paymentMethodManualTransfer: string;
  /** Manual option when the seller takes BLIK transfers to a phone number only. */
  paymentMethodManualBlik: string;
  /** Manual option when the seller takes both. */
  paymentMethodManualBoth: string;
  /** What paying by hand means: the details come after the order is placed. */
  paymentMethodManualDescription: string;
  /** Shown with a selected manual option that includes BLIK to a phone number. */
  paymentMethodManualBlikNote: string;
  /** Cash on delivery option. */
  paymentMethodCod: string;
  /** Hint under the cash on delivery option. */
  paymentMethodCodDescription: string;
  /** Error shown when the shop refused cash on delivery for the order. */
  paymentMethodCodUnavailable: string;
  /** Status while the provider confirms a payment started from an express button. */
  expressPending: string;
  /** After Apple Pay or Google Pay: the amount changed since the sheet showed it, so nothing was charged. */
  walletPriceChanged: string;
  /** The lines of the cart changed since the sheet was opened, so nothing was charged. */
  walletCartChanged: string;
  /** The shop does not send these goods to the address picked in the sheet of Apple Pay or Google Pay. */
  walletNoDelivery: string;
  /** The goods became free while the sheet was open: nobody takes a payment of nothing, and a cart of 0 has no checkout. */
  walletFree: string;
  /** No answer came to the payment: it is being looked up. */
  walletChecking: string;
  /** And it could not be found out. */
  walletUnchecked: string;
  /** The buyer asked about the payment, or wants to end it. */
  walletAsking: string;
  /** The bank wants the buyer, and they came back without it. */
  walletAtBank: string;
  /** The wallet's card was refused, and the payment provider has a page for another way. */
  walletOtherPage: string;
  /** The earlier payment could not be ended, so both can be charged. */
  walletTwice: string;
  /** The earlier payment was ended, because the buyer wants to pay another way. */
  walletEnded: string;
  /** A parcel to a locker without a locker. */
  walletNoPoint: string;
  /** Link to the page where the payment is finished. */
  walletFinish: string;
  /** Button: end this payment and pay another way. */
  walletAnotherWay: string;
  /** Button: ask about the payment now. */
  walletCheck: string;
  /** Link to the shop's e-mail. */
  walletContact: string;
  /** Google's sheet cannot show another total: `{amount}` is the new one. */
  walletNewPrice: string;
  /** The shop took the chosen delivery off while the sheet was open, so nothing was charged. */
  walletMethodGone: string;
  /** Starts what is said of a purchase that is not the one in the cart now. */
  walletEarlier: string;
  /** Beside what is paid or placed: another payment can still go through. */
  walletMayPass: string;
  /** Or the buyer has paid it, and it waits to be confirmed. */
  walletAcceptedToo: string;
  /** Two payments of one purchase went through. */
  walletPaidTwice: string;
  /** The gateway has the payment of a wallet for a while, and the bank has not confirmed it. */
  walletUnconfirmed: string;
  /** The purchase is paid, and a second order waits for a transfer or for cash on delivery. */
  walletPaidAndPlaced: string;
  /** Both, after two payments. */
  walletPaidTwiceAndPlaced: string;
  /** An order to be paid by transfer or on delivery is placed. */
  walletPlaced: string;
  /** And more than one. */
  walletPlacedTwice: string;
  /** Link to such an order. */
  walletOrder: string;
  /** What a payment is called where it is named: a card, or one with no better name. */
  paymentCard: string;
  paymentOnline: string;
  /** What each payment of a list came to: "Card, 12:31 · paid". */
  paymentPaid: string;
  paymentLater: string;
  paymentAccepted: string;
  paymentOpen: string;
  /** Apple's sheet, under the field with a code that does not work for this cart. */
  walletCodeInvalid: string;
  /** The same place, when the code could not be checked. */
  walletCodeUnchecked: string;
  /** In the sheet, under a delivery that came in the place of the chosen one. */
  walletDeliveryReplaced: string;
  /** A line of the sheet: the products together. */
  walletSubtotal: string;
  /** Status after the provider confirmed the payment. */
  expressConfirmed: string;
  /** Status when the provider reports a failed payment. */
  expressFailed: string;
  /** Status when the buyer cancelled the provider's payment flow. */
  expressCancelled: string;
  /** The buyer has paid, and the payment waits to be confirmed. */
  expressPendingLong: string;
  /** Error shown when the provider's button could not be loaded. */
  expressLoadFailed: string;
  /** Error shown when the cart cannot be paid with this provider right now. */
  expressCartUnavailable: string;
  /** Error shown when another tab/provider changed the same cart line. */
  expressCartConflict: string;
  /** Shown when the server total changed between mounting and paying. */
  expressPriceChanged: string;
  /** Error shown when a product could not be added before the InPost binding. */
  expressProductUnavailable: string;
};

export type CheckoutTextKey = keyof CheckoutTexts;

export const CHECKOUT_TEXT_TABLES: LocaleTables<CheckoutTextKey> = {
  en: {
    cart: "Cart",
    continueShopping: "Continue shopping",
    emptyCart: "Your cart is empty.",
    total: "Total:",
    delivery: "+ delivery",
    chooseCountry: "Choose a country",
    nextStep: "Go to checkout",
    orDivider: "or",
    unavailableProducts: "Not all products are available.",
    unavailableProduct: "Unavailable product",
    checkoutFailed: "Something went wrong. Please try again later.",
    noPaymentGateway:
      "This shop doesn't accept online payments yet. Try again later or contact the seller.",
    gatewayNotConfigured:
      "Payments in this shop are not set up correctly. Try again later or contact the seller.",
    shippingNotConfigured:
      "Delivery in this shop is not configured yet. Try again later or contact the seller.",
    mixedRecurring:
      "Subscriptions and one-time products cannot be paid for together. Pay for them in separate orders.",
    currencyUnsupported:
      "The shop doesn't accept payments in this currency. Contact the seller.",
    priceChanged: "The product price has changed. Refresh the page to see the current price.",
    priceUpdated: "The price changed: was {was}, now {now}.",
    reviewPrices: "Check the prices and the total, then continue.",
    walletsUpdating: "Updating the cart…",
    updateFailed: "Could not update this item. Your cart is unchanged.",
    close: "Close cart",
    remove: "Remove",
    quantity: "Quantity",
    increaseQuantity: "Increase quantity",
    decreaseQuantity: "Decrease quantity",
    openCart: "Open cart",
    cartItemsCount: "Items in cart",
    lowestPrice30Days: "Lowest price in the last 30 days:",
    noPriceHistory: "No price data for the last 30 days",
    redirectFailed: "Could not redirect to the payment. Please try again later.",
    subscriptionUnsupported: "Subscriptions cannot be added to the cart yet.",
    searchCountry: "Find a country",
    noCountriesFound: "No countries found",
    countryRequired: "Choose a country to continue.",
    paymentForCart: "Cart payment",
    coupon: "Coupon",
    extrasCalculatedNext:
      "Discounts, shipping and taxes are calculated at the next step",
    shippingTaxesNext: "Shipping and taxes are calculated at the next step",
    discountsTaxesNext: "Discounts and taxes are calculated at the next step",
    taxesNext: "Taxes are calculated at the next step",
    deliveryCost: "Delivery {price}",
    deliveryPriceFrom: "from {price}",
    deliveryFree: "Free delivery",
    deliveryFreeMissing: "{amount} more for free delivery",
    deliveryPickup: "Personal pickup only, {price}",
    deliveryPickupFree: "Personal pickup only, no charge",
    deliveryDaysOne: "{days} business day",
    deliveryDaysFew: "{days} business days",
    deliveryDaysMany: "{days} business days",
    discountCustomer: "Your discount −{percent}%",
    discountCustomerNoPercent: "Your discount",
    discountClub: "Club discount",
    discountClubNamed: "Club discount · {name}",
    discountCoupon: "Discount code",
    discountCouponNamed: "Code {code}",
    couponChecking: "Checking the code {code}…",
    couponUnchecked: "We couldn't check the code {code} now. We'll check it at checkout.",
    couponRefused: "The code {code} can't be used now.",
    couponMinimum: "The code {code} works for orders from {amount}.",
    couponEmail: "The code {code} works for selected e-mail addresses. We'll check it once you give yours at checkout.",
    couponClub: "The code {code} is for club members. We'll check it once you confirm your e-mail at checkout.",
    couponMissing: "Add {amount} more to get the discount.",
    couponDeliveryCounts: "That is before delivery, and its cost counts too.",
    couponMissingWithDelivery: "Add {amount} more to get the discount, delivery included.",
    couponOnlyWith: "The code {code} works only if you choose {names}.",
    couponNotWith: "The code {code} doesn't work if you choose {names}.",
    couponDearerThen: "Without the code you then pay {amount} less.",
    couponCanBeDearerThen: "You may then pay less without the code.",
    couponSomeDeliveries: "certain delivery options",
    couponDearerWith: "If you choose {names}, you pay {amount} less without the code.",
    couponDearerWithSome: "If you choose {names}, you pay less without the code.",
    deliveryOrPickup: "Personal pickup {price}",
    deliveryNobody: "The shop doesn't deliver these products now. Contact the seller.",
    deliveryNobodyHere: "The shop doesn't deliver these products to this country. Choose another country.",
    deliveryUnchecked: "We couldn't check the delivery price. You'll see it at checkout.",
    couponNotInWallets: "The code {code} doesn't work with these buttons. To use it, go to checkout.",
    couponWalletPrices: "{wallets} without the code: {price}. With the code at checkout: {withCode}.",
    products: "Products:",
    couponDelivery: "We'll take the code {code} off once you choose a paid delivery.",
    couponProducts: "The code {code} works for selected products only, and your cart has others too.",
    couponApplied: "The code {code} takes {amount} off.",
    couponRetry: "Check again",
    couponRestore: "Bring back the code {code}",
    productsAfterDiscount: "Products after the discount:",
    totalWithDelivery: "Total with delivery:",
    totalWithDeliveryFrom: "Total with delivery from:",
    couponRemove: "Remove the code {code}",
    couponRemoved: "The code {code} is removed.",
    couponRegularPrice: "You'll pay the regular price.",
    couponSale: "The code {code} doesn't work on orders with a product on sale.",
    couponSubscription: "The code {code} doesn't work on subscriptions.",
    couponTooLow: "With the code {code} the total would be below the smallest payment this shop takes.",
    couponOwnPrice: "With the code {code} the price would be below the lowest one the seller takes.",
    couponNotMember: "The code {code} is for a club your e-mail address is not in.",
    couponTooLittle: "After the discount, too little would be left to pay.",
    couponFromQuantity: "The code {code} works from {amount} items.",
    couponFromPrice: "The code {code} works from a price of {amount}.",
    couponProductNamed: "The code {code} doesn't cover {names}. Remove it from the cart to get the discount.",
    couponProductsNamed: "The code {code} doesn't cover {names}. Remove them from the cart to get the discount.",
    couponRemoveNamed: "Remove {names} from the cart to get the discount.",
    couponOneName: "“{first}”",
    couponTwoNames: "“{first}” and “{second}”",
    couponMoreNames: "“{first}”, “{second}” and {count} more",
    couponDearer: "Without the code you pay {amount} less: {total}.",
    couponCanBeDearer: "You may pay less without the code: {total}.",
    couponLost: "The code {code} doesn't combine with this discount.",
    discountsSaved: "{discounts}: you save {amount}.",
    discountNotApplied: "not applied",
    discountStruckReason: "Doesn't combine — we picked the better discount",
    customerDiscountSignInHint:
      "Have a regular customer discount? You can sign in at checkout.",
    customerDiscountAtCheckout: "We'll apply your discount at checkout.",
    confirmEmailNext: "Confirm your e-mail at checkout to keep the discount.",
    loadFailed: "Could not load your cart.",
    retry: "Try again",
    paymentMethodLegend: "How would you like to pay?",
    paymentMethodOnline: "Pay online",
    paymentMethodOnlineDescription:
      "Card, BLIK code or instant bank payment. You pay right away.",
    paymentMethodManualTransfer: "Bank transfer",
    paymentMethodManualBlik: "BLIK – transfer to a phone number",
    paymentMethodManualBoth: "Bank transfer or BLIK to a phone number",
    paymentMethodManualDescription:
      "You pay in your bank's app. We show the payment details after you place the order, and the order waits for your payment.",
    paymentMethodManualBlikNote:
      "This is not a BLIK code payment – you do not enter a 6‑digit code.",
    paymentMethodCod: "Cash on delivery",
    paymentMethodCodDescription:
      "You pay the courier in cash or by card when you receive the parcel.",
    paymentMethodCodUnavailable:
      "Cash on delivery is not available for this order. Choose another way to pay.",
    expressPending: "Confirming your payment…",
    walletPriceChanged: "The price has changed, so we didn't charge you. Check the new total and pay again.",
    walletCartChanged: "Your cart has changed, so we didn't charge you. Check it and pay again.",
    walletNoDelivery: "We don't deliver to this address. Choose another address or go to checkout.",
    walletFree: "These products are free now, so we didn't charge you. To order them, contact the shop.",
    walletChecking: "We don't know yet if the payment went through. We're checking it, so don't pay again now.",
    walletUnchecked: "We still don't know if the payment went through. Check it again before you pay another way.",
    walletAsking: "Checking the payment…",
    walletAtBank: "This payment isn't finished. Complete it or pay another way.",
    walletOtherPage: "The card was declined, so we didn't charge you. You can pay on the payment provider's page.",
    walletTwice: "We have no confirmation that it was cancelled. If you pay again and the earlier payment goes through too, you'll be charged twice.",
    walletEnded: "The earlier payment is cancelled, so you won't be charged for it. You can pay again.",
    walletNoPoint: "This delivery needs a pickup point, so we didn't charge you. Choose one and pay again.",
    walletFinish: "Complete payment",
    walletAnotherWay: "Pay another way",
    walletCheck: "Check the payment",
    walletContact: "Email the shop",
    walletCodeInvalid: "This code doesn't work for this cart.",
    walletCodeUnchecked: "We couldn't check the code. Try again.",
    walletDeliveryReplaced: "The delivery you chose earlier isn't available here.",
    walletNewPrice: "The price has changed, so we didn't charge you. The new total is {amount}. Close this window and pay again.",
    walletMethodGone: "This delivery option is no longer available, so we didn't charge you. Choose another one and pay again.",
    walletEarlier: "Your earlier purchase:",
    walletMayPass: "Another payment can still go through, so don't complete it.",
    walletAcceptedToo: "Another payment was accepted and is waiting to be confirmed. Don't pay again.",
    walletPaidTwice: "This purchase was paid for more than once. Contact the shop to get the extra payment back.",
    walletUnconfirmed: "The bank hasn't confirmed this payment yet. Check it again before you pay another way.",
    walletPaidAndPlaced:
      "This purchase is already paid. You also have an order for it to be paid later. Contact the shop to say which one to keep.",
    walletPaidTwiceAndPlaced:
      "This purchase was paid for more than once, and you also have an order for it to be paid later. Contact the shop about the extra payment and that order.",
    walletPlaced: "Your order is placed. You'll pay for it later.",
    walletPlacedTwice:
      "You have more than one order for this purchase, each to be paid later. If you want only one, contact the shop.",
    walletOrder: "View order",
    paymentCard: "Card",
    paymentOnline: "Online payment",
    paymentPaid: "paid",
    paymentLater: "to be paid later",
    paymentAccepted: "waiting to be confirmed",
    paymentOpen: "may still go through",
    walletSubtotal: "Subtotal",
    expressConfirmed: "Payment confirmed. Thank you!",
    expressFailed: "The payment didn't go through. You can pay again.",
    expressCancelled: "Payment cancelled. Your cart is unchanged.",
    expressPendingLong:
      "Your payment was accepted and is waiting to be confirmed. Don't pay again. We'll e-mail you when it's confirmed.",
    expressLoadFailed:
      "Could not load this payment button. Try again later or use the regular checkout.",
    expressCartUnavailable:
      "This cart cannot be paid with this method right now. Try again later.",
    expressCartConflict:
      "Your cart changed in another tab or in the provider's app. Review the quantities and try again.",
    expressPriceChanged:
      "Your cart total changed. Check the new total and try again.",
    expressProductUnavailable:
      "This product cannot be paid for right now. Try again later.",
  },
  pl: {
    cart: "Koszyk",
    continueShopping: "Wróć do zakupów",
    emptyCart: "Brak produktów w koszyku.",
    total: "Suma:",
    delivery: "+ dostawa",
    chooseCountry: "Wybierz kraj",
    nextStep: "Przejdź do kasy",
    orDivider: "lub",
    unavailableProducts: "Nie wszystkie produkty są dostępne w magazynie.",
    unavailableProduct: "Produkt niedostępny",
    checkoutFailed: "Coś poszło nie tak. Spróbuj ponownie później.",
    noPaymentGateway:
      "Ten sklep nie przyjmuje jeszcze płatności online. Spróbuj ponownie później lub skontaktuj się ze sprzedawcą.",
    gatewayNotConfigured:
      "Płatności w tym sklepie nie są poprawnie skonfigurowane. Spróbuj ponownie później lub skontaktuj się ze sprzedawcą.",
    shippingNotConfigured:
      "Dostawa w tym sklepie nie jest jeszcze skonfigurowana. Spróbuj ponownie później lub skontaktuj się ze sprzedawcą.",
    mixedRecurring:
      "Subskrypcji i produktów jednorazowych nie można opłacić razem. Opłać je w osobnych zamówieniach.",
    currencyUnsupported:
      "Sklep nie przyjmuje płatności w tej walucie. Skontaktuj się ze sprzedawcą.",
    priceChanged: "Cena produktu się zmieniła. Odśwież stronę, aby zobaczyć aktualną cenę.",
    priceUpdated: "Cena się zmieniła: była {was}, jest {now}.",
    reviewPrices: "Sprawdź ceny i sumę, a potem przejdź dalej.",
    walletsUpdating: "Aktualizujemy koszyk…",
    updateFailed: "Nie udało się zmienić tej pozycji. Koszyk pozostał bez zmian.",
    close: "Zamknij koszyk",
    remove: "Usuń",
    quantity: "Ilość",
    increaseQuantity: "Zwiększ ilość",
    decreaseQuantity: "Zmniejsz ilość",
    openCart: "Otwórz koszyk",
    cartItemsCount: "Produktów w koszyku",
    lowestPrice30Days: "Najniższa cena z 30 dni:",
    noPriceHistory: "Brak danych o cenie z ostatnich 30 dni",
    redirectFailed:
      "Nie udało się przekierować do płatności. Spróbuj ponownie później.",
    subscriptionUnsupported: "Subskrypcji nie można jeszcze dodać do koszyka.",
    searchCountry: "Znajdź kraj",
    noCountriesFound: "Nie znaleziono krajów",
    countryRequired: "Wybierz kraj, aby przejść dalej.",
    paymentForCart: "Płatność za koszyk",
    coupon: "Kupon",
    extrasCalculatedNext: "Rabaty, dostawa i podatki w następnym kroku",
    shippingTaxesNext: "Dostawa i podatki w następnym kroku",
    discountsTaxesNext: "Rabaty i podatki w następnym kroku",
    taxesNext: "Podatki w następnym kroku",
    deliveryCost: "Dostawa {price}",
    deliveryPriceFrom: "od {price}",
    deliveryFree: "Darmowa dostawa",
    deliveryFreeMissing: "Do darmowej dostawy brakuje {amount}",
    deliveryPickup: "Tylko odbiór osobisty, {price}",
    deliveryPickupFree: "Tylko odbiór osobisty, bez opłat",
    deliveryDaysOne: "{days} dzień roboczy",
    deliveryDaysFew: "{days} dni robocze",
    deliveryDaysMany: "{days} dni roboczych",
    discountCustomer: "Rabat dla Ciebie −{percent}%",
    discountCustomerNoPercent: "Rabat dla Ciebie",
    discountClub: "Rabat klubowy",
    discountClubNamed: "Rabat klubowy · {name}",
    discountCoupon: "Kod rabatowy",
    discountCouponNamed: "Kod {code}",
    couponChecking: "Sprawdzamy kod {code}…",
    couponUnchecked: "Nie udało się teraz sprawdzić kodu {code}. Sprawdzimy go przy płatności.",
    couponRefused: "Nie możemy teraz użyć kodu {code}.",
    couponMinimum: "Kod {code} działa przy zamówieniu od {amount}.",
    couponEmail: "Kod {code} działa dla wybranych adresów e-mail. Sprawdzimy go przy płatności, gdy podasz swój.",
    couponClub: "Kod {code} jest dla członków klubu. Sprawdzimy go przy płatności, gdy potwierdzisz swój e-mail.",
    couponMissing: "Do rabatu brakuje {amount}.",
    couponDeliveryCounts: "To kwota przed dostawą. Jej koszt też się liczy.",
    couponMissingWithDelivery: "Do rabatu brakuje {amount}, licząc z dostawą.",
    couponOnlyWith: "Kod {code} działa tylko, gdy wybierzesz {names}.",
    couponNotWith: "Kod {code} nie działa, gdy wybierzesz {names}.",
    couponDearerThen: "Bez kodu zapłacisz wtedy o {amount} mniej.",
    couponCanBeDearerThen: "Bez kodu możesz wtedy zapłacić mniej.",
    couponSomeDeliveries: "niektóre sposoby dostawy",
    couponDearerWith: "Gdy wybierzesz {names}, bez kodu zapłacisz o {amount} mniej.",
    couponDearerWithSome: "Gdy wybierzesz {names}, bez kodu zapłacisz mniej.",
    deliveryOrPickup: "Odbiór osobisty {price}",
    deliveryNobody: "Sklep nie dostarcza teraz tych produktów. Napisz do sprzedawcy.",
    deliveryNobodyHere: "Sklep nie dostarcza tych produktów do tego kraju. Wybierz inny kraj.",
    deliveryUnchecked: "Nie udało się sprawdzić ceny dostawy. Zobaczysz ją w kasie.",
    couponNotInWallets: "Kod {code} nie działa z tymi przyciskami. Żeby z niego skorzystać, przejdź do kasy.",
    couponWalletPrices: "{wallets} bez kodu: {price}. Z kodem w kasie: {withCode}.",
    products: "Produkty:",
    couponDelivery: "Kod {code} odejmiemy, gdy wybierzesz płatną dostawę.",
    couponProducts: "Kod {code} działa tylko na wybrane produkty, a w koszyku są też inne.",
    couponApplied: "Kod {code} obniża cenę o {amount}.",
    couponRetry: "Sprawdź ponownie",
    couponRestore: "Przywróć kod {code}",
    productsAfterDiscount: "Produkty po rabacie:",
    totalWithDelivery: "Razem z dostawą:",
    totalWithDeliveryFrom: "Razem z dostawą od:",
    couponRemove: "Usuń kod {code}",
    couponRemoved: "Kod {code} usunięty.",
    couponRegularPrice: "Kupisz w zwykłej cenie.",
    couponSale: "Kod {code} nie działa na zamówienia z produktem w promocji.",
    couponSubscription: "Kod {code} nie działa na subskrypcje.",
    couponTooLow: "Z kodem {code} kwota byłaby niższa niż najmniejsza płatność w tym sklepie.",
    couponOwnPrice: "Z kodem {code} cena byłaby niższa niż najniższa, jaką przyjmuje sprzedawca.",
    couponNotMember: "Kod {code} jest dla klubu, w którym nie ma Twojego adresu e-mail.",
    couponTooLittle: "Po zniżce zostałoby za mało do zapłaty.",
    couponFromQuantity: "Kod {code} zadziała od {amount} sztuk.",
    couponFromPrice: "Kod {code} zadziała przy cenie od {amount}.",
    couponProductNamed: "Kod {code} nie obejmuje produktu {names}. Usuń go z koszyka, żeby skorzystać ze zniżki.",
    couponProductsNamed: "Kod {code} nie obejmuje produktów: {names}. Usuń je z koszyka, żeby skorzystać ze zniżki.",
    couponRemoveNamed: "Usuń {names} z koszyka, żeby skorzystać ze zniżki.",
    couponOneName: "„{first}”",
    couponTwoNames: "„{first}” i „{second}”",
    couponMoreNames: "„{first}”, „{second}” i jeszcze {count}",
    couponDearer: "Bez kodu zapłacisz o {amount} mniej: {total}.",
    couponCanBeDearer: "Bez kodu możesz zapłacić mniej: {total}.",
    couponLost: "Kod {code} nie łączy się z tym rabatem.",
    discountsSaved: "{discounts}: oszczędzasz {amount}.",
    discountNotApplied: "nie naliczono",
    discountStruckReason: "Nie łączy się — wybraliśmy korzystniejszy rabat",
    customerDiscountSignInHint:
      "Masz rabat stałego klienta? Zalogujesz się w kasie.",
    customerDiscountAtCheckout: "Rabat dla Ciebie naliczymy w kasie.",
    confirmEmailNext: "W kasie potwierdź swój e-mail, żeby zachować rabat.",
    loadFailed: "Nie udało się wczytać koszyka.",
    retry: "Spróbuj ponownie",
    paymentMethodLegend: "Jak chcesz zapłacić?",
    paymentMethodOnline: "Zapłać online",
    paymentMethodOnlineDescription:
      "Karta, kod BLIK lub szybki przelew. Płacisz od razu.",
    paymentMethodManualTransfer: "Przelew bankowy",
    paymentMethodManualBlik: "BLIK – przelew na telefon",
    paymentMethodManualBoth: "Przelew lub BLIK na telefon",
    paymentMethodManualDescription:
      "Zapłacisz w aplikacji swojego banku. Dane do płatności pokażemy po złożeniu zamówienia, a zamówienie poczeka na Twoją wpłatę.",
    paymentMethodManualBlikNote:
      "To nie jest płatność kodem BLIK – nie wpisujesz 6‑cyfrowego kodu.",
    paymentMethodCod: "Płatność przy odbiorze",
    paymentMethodCodDescription:
      "Zapłacisz kurierowi gotówką lub kartą, gdy odbierzesz przesyłkę.",
    paymentMethodCodUnavailable:
      "Płatność przy odbiorze nie jest dostępna dla tego zamówienia. Wybierz inną formę płatności.",
    expressPending: "Potwierdzamy płatność…",
    walletPriceChanged: "Cena się zmieniła, więc nic nie pobraliśmy. Sprawdź nową kwotę i zapłać jeszcze raz.",
    walletCartChanged: "Koszyk się zmienił, więc nic nie pobraliśmy. Sprawdź go i zapłać jeszcze raz.",
    walletNoDelivery: "Nie dostarczamy pod ten adres. Wybierz inny adres lub przejdź do kasy.",
    walletFree: "Te produkty są teraz za darmo, więc nic nie pobraliśmy. Żeby je zamówić, napisz do sklepu.",
    walletChecking: "Nie wiemy jeszcze, czy płatność przeszła. Sprawdzamy to, więc nie płać teraz drugi raz.",
    walletUnchecked: "Nadal nie wiemy, czy płatność przeszła. Sprawdź ją jeszcze raz, zanim zapłacisz inaczej.",
    walletAsking: "Sprawdzamy płatność…",
    walletAtBank: "Ta płatność nie jest dokończona. Dokończ ją albo zapłać inaczej.",
    walletOtherPage: "Karta została odrzucona, więc nic nie pobraliśmy. Możesz zapłacić na stronie operatora płatności.",
    walletTwice: "Nie mamy potwierdzenia anulowania. Jeśli zapłacisz jeszcze raz, a\u00a0wcześniejsza płatność też przejdzie, zapłacisz dwa razy.",
    walletEnded: "Poprzednia płatność jest anulowana, więc za nią nie zapłacisz. Możesz zapłacić jeszcze raz.",
    walletNoPoint: "Do tej dostawy trzeba wybrać punkt odbioru, więc nic nie pobraliśmy. Wybierz go i zapłać jeszcze raz.",
    walletFinish: "Dokończ płatność",
    walletAnotherWay: "Zapłać inaczej",
    walletCheck: "Sprawdź płatność",
    walletContact: "Napisz do sklepu",
    walletCodeInvalid: "Ten kod nie działa dla tego koszyka.",
    walletCodeUnchecked: "Nie udało się sprawdzić kodu. Spróbuj jeszcze raz.",
    walletDeliveryReplaced: "Wybrana wcześniej dostawa nie jest tu dostępna.",
    walletNewPrice: "Cena się zmieniła, więc nic nie pobraliśmy. Nowa kwota to {amount}. Zamknij to okno i zapłać jeszcze raz.",
    walletMethodGone: "Ta dostawa nie jest już dostępna, więc nic nie pobraliśmy. Wybierz inną i zapłać jeszcze raz.",
    walletEarlier: "Poprzednie zakupy:",
    walletMayPass: "Inna płatność może jeszcze przejść, więc jej nie kończ.",
    walletAcceptedToo: "Inna płatność została przyjęta i\u00a0czeka na potwierdzenie. Nie płać jeszcze raz.",
    walletPaidTwice: "Te zakupy są opłacone więcej niż raz. Napisz do sklepu w\u00a0sprawie zwrotu nadpłaty.",
    walletUnconfirmed: "Bank jeszcze nie potwierdził tej płatności. Sprawdź ją jeszcze raz, zanim zapłacisz inaczej.",
    walletPaidAndPlaced:
      "Te zakupy są już opłacone. Masz na nie też zamówienie z\u00a0płatnością później. Napisz do sklepu, które zostawić.",
    walletPaidTwiceAndPlaced:
      "Te zakupy są opłacone więcej niż raz, a\u00a0masz na nie też zamówienie z\u00a0płatnością później. Napisz do sklepu w\u00a0sprawie zwrotu nadpłaty i\u00a0tego zamówienia.",
    walletPlaced: "Zamówienie jest złożone. Zapłacisz za nie później.",
    walletPlacedTwice:
      "Masz więcej niż jedno zamówienie na te zakupy, każde z\u00a0płatnością później. Jeśli chcesz tylko jedno, napisz do sklepu.",
    walletOrder: "Zobacz zamówienie",
    paymentCard: "Karta",
    paymentOnline: "Płatność online",
    paymentPaid: "opłacone",
    paymentLater: "do zapłaty później",
    paymentAccepted: "czeka na potwierdzenie",
    paymentOpen: "może jeszcze przejść",
    walletSubtotal: "Produkty razem",
    expressConfirmed: "Płatność potwierdzona. Dziękujemy!",
    expressFailed: "Płatność się nie udała. Możesz zapłacić jeszcze raz.",
    expressCancelled: "Płatność została anulowana. Koszyk pozostał bez zmian.",
    expressPendingLong:
      "Płatność została przyjęta i\u00a0czeka na potwierdzenie. Nie płać drugi raz. Gdy ją potwierdzimy, dostaniesz e-mail.",
    expressLoadFailed:
      "Nie udało się wczytać przycisku płatności. Spróbuj ponownie później lub skorzystaj ze zwykłego koszyka.",
    expressCartUnavailable:
      "Tego koszyka nie można teraz opłacić tą metodą. Spróbuj ponownie później.",
    expressCartConflict:
      "Koszyk zmienił się w innej karcie lub w aplikacji przewoźnika. Sprawdź ilości i spróbuj ponownie.",
    expressPriceChanged:
      "Suma koszyka się zmieniła. Sprawdź nową sumę i spróbuj ponownie.",
    expressProductUnavailable:
      "Nie można teraz zapłacić za ten produkt. Spróbuj ponownie później.",
  },
};

/** Default texts for a locale merged with the caller overrides. */
export function resolveCheckoutTexts(
  locale: string,
  overrides?: Partial<CheckoutTexts>,
): CheckoutTexts {
  return resolveTexts(CHECKOUT_TEXT_TABLES, locale, overrides);
}

export function getCheckoutText(
  key: CheckoutTextKey,
  locale: string,
  overrides?: Partial<CheckoutTexts>,
): string {
  return lookupText(resolveCheckoutTexts(locale, overrides), key);
}

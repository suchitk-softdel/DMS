// Modules of the Dealer App, matching SRS v1.0 section 3, plus Order Approvals
// for the manufacturer's order desk (dealers send orders, the manufacturer
// approves or rejects them).
// The Dealer Copilot (FR-COP) is not a module: it is a panel available on
// every screen, so it has no key or route here.
export const MODULES = Object.freeze({
  HOME: 'home', // FR-HOME
  DEALER_360: 'dealer360', // FR-D360
  ORDERS: 'orders', // FR-ORD (orders and quotes)
  PLACE_ORDERS: 'placeOrders', // the dealer sells its stock to customers
  INVENTORY: 'inventory', // FR-INV
  INCENTIVES: 'incentives', // FR-INC (incentives and training)
  WARRANTY: 'warranty', // FR-WAR (warranty and claims)
  SALES_COACH: 'salesCoach', // FR-SC
  ORDER_APPROVALS: 'orderApprovals', // manufacturer login only
})

export const MODULE_PATHS = Object.freeze({
  [MODULES.HOME]: '/',
  [MODULES.DEALER_360]: '/dealer-360',
  [MODULES.ORDERS]: '/orders',
  [MODULES.PLACE_ORDERS]: '/place-orders',
  [MODULES.INVENTORY]: '/inventory',
  [MODULES.INCENTIVES]: '/incentives',
  [MODULES.WARRANTY]: '/warranty',
  [MODULES.SALES_COACH]: '/sales-coach',
  [MODULES.ORDER_APPROVALS]: '/order-approvals',
})

// Routes that are not tied to a permission-controlled module.
export const PUBLIC_PATHS = Object.freeze({
  LOGIN: '/login',
  UNAUTHORIZED: '/unauthorized',
})

// Destinations in the navigation rail that are not separate modules:
// - Copilot is available to every role (SRS FR-COP-1), so it has no module key.
export const COPILOT_PATH = '/copilot'
// - Claim Insights is the manufacturer's second screen; it uses the same
//   permission as Order Approvals (the manufacturer login).
export const CLAIM_INSIGHTS_PATH = '/claim-insights'
// - Order Details is the manufacturer's order list (approve or reject), with the
//   same permission. Notification links and the order search open it.
export const ORDER_DETAILS_PATH = '/order-details'
// - Warranty Management is where the manufacturer decides dealers' warranty
//   claims, with the same permission.
export const WARRANTY_MANAGEMENT_PATH = '/warranty-management'
// - Proposals is where the dealer offers its customers products and prices and
//   marks the job installed. Same permission as Place Orders (selling to customers).
export const PROPOSALS_PATH = '/proposals'

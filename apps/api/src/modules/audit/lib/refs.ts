/** "#AB12CD": a short, stable way to name an order in sentences. */
export const orderRef = (orderId: string) =>
  `#${orderId.slice(-6).toUpperCase()}`;

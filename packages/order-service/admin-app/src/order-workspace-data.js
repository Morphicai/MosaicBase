export async function loadOrderWorkspace(api, orderNo) {
  if (!orderNo) return { initialList: await api("orders?") };

  const path = "orders/" + encodeURIComponent(orderNo);
  const [order, events] = await Promise.all([api(path + "/workspace"), api(path + "/events")]);
  const subscription = order.subscriptionId
    ? await api("subscriptions/" + encodeURIComponent(order.subscriptionId))
    : null;
  return { initialDetail: { order, events: events.items, subscription } };
}

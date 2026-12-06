/**
 * Pure routing decision for a notification tap.
 *
 * Every notification payload may carry:
 *  - route:         the screen to open (defaults to the Updates tab)
 *  - notificationId: open that specific notification's detail (Updates tab)
 *  - anzsco:        open that occupation's detail (occupations screen)
 *
 * Before this helper existed, the tap handler pushed only the route string
 * and silently dropped `anzsco`, so occupation-change notifications landed
 * on the occupations list instead of the occupation the notification was
 * about. Kept dependency-free so it can be unit-tested with node --test.
 */
export interface NotificationRouteTarget {
  pathname: string;
  params?: Record<string, string>;
}

export function notificationTarget(
  data?: Record<string, unknown> | null,
): NotificationRouteTarget {
  const route =
    typeof data?.route === 'string' && data.route
      ? data.route
      : '/(tabs)/notifications';
  const params: Record<string, string> = {};
  if (typeof data?.notificationId === 'string' && data.notificationId) {
    params.notificationId = data.notificationId;
  }
  if (typeof data?.anzsco === 'string' && data.anzsco) {
    params.anzsco = data.anzsco;
  }
  return Object.keys(params).length > 0
    ? { pathname: route, params }
    : { pathname: route };
}

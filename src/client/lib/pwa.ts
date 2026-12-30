import { useEffect, useRef, useState } from 'react';

export function useOnlineStatus(onReconnect?: () => void): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const onReconnectRef = useRef(onReconnect);
  onReconnectRef.current = onReconnect;

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      onReconnectRef.current?.();
    };
    const handleOffline = () => setOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return online;
}

export function registerServiceWorker(
  onUpdateAvailable: (applyUpdate: () => void) => void,
): void {
  if (
    !import.meta.env.PROD ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return;
  }

  let refreshing = false;
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (refreshing) {
      return;
    }
    refreshing = true;
    window.location.reload();
  });

  const notifyWaiting = (worker: ServiceWorker) => {
    onUpdateAvailable(() => {
      worker.postMessage({ type: 'SKIP_WAITING' });
    });
  };

  void navigator.serviceWorker
    .register('/sw.js')
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        notifyWaiting(registration.waiting);
      }

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) {
          return;
        }
        installing.addEventListener('statechange', () => {
          if (
            installing.state === 'installed' &&
            navigator.serviceWorker.controller
          ) {
            notifyWaiting(installing);
          }
        });
      });
    })
    .catch(() => {
      // Ignore registration failure on unsupported / private browsing contexts
    });
}

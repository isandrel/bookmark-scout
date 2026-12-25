import '@/styles/theme.css';

applyCachedPopupSize();
mountExtensionPage(<PopupPage surface="popup" />, { preload: preloadPopupPage });

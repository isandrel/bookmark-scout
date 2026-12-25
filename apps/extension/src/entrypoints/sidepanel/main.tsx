import '@/styles/theme.css';

// The side panel shows the same page as the popup.
mountExtensionPage(<PopupPage surface="side_panel" />, {
  titleKey: 'page_sidePanel',
  preload: preloadPopupPage,
});

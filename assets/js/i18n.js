/**
 * FAIR MED — Bilingual Localization (English & Hindi)
 */
(function (globalScope) {
  'use strict';

  const TRANSLATIONS = {
    en: {
      brand_subtitle: 'Zero Disaster Pricing',
      nav_explore: 'Explore',
      nav_compare: 'Compare',
      nav_why: 'Why Fair Med',
      nav_billing: 'Demo Checkout',
      nav_orders: 'My Orders',
      nav_admin: 'Admin',
      nav_cart: 'Cart',
      auth_signin: 'Google Sign In',
      auth_guest: 'Guest Mode',
      auth_signout: 'Sign Out',
      hero_pill: '0% Surge Pricing · Educational SDG 2026 Prototype',
      hero_title_1: 'Healthcare Without',
      hero_title_2: 'Disaster Pricing.',
      hero_desc: 'Explore 50 transparent demo healthcare entries — compare pre-disaster reference prices and test interactive demo ordering for permitted first-aid & medical supplies.',
      hero_search_ph: 'Search 50 supplies & demo medicines (e.g., Gauze, Oximeter, Paracetamol)...',
      hero_search_btn: 'Search',
      hero_cta_explore: 'Explore 50 Items',
      hero_cta_compare: 'Compare Prices',
      stat_1_label: 'Demo Catalogue Items',
      stat_2_label: 'Disaster Surge Pricing',
      stat_3_label: 'Demo Savings vs Benchmark',
      stat_4_label: 'Disaster-Resilient Model',
      catalog_pill: 'Single-Source 50-Item Demo Catalogue',
      catalog_heading: 'Explore All 50 Healthcare & First-Aid Items',
      catalog_desc: '30 permitted first-aid & healthcare supplies support interactive demo checkout. 20 medicine entries are strictly Demo-Only educational references (no medicine sales or prescriptions).',
      catalog_search_ph: 'Search by item name, composition, SKU, or category...',
      catalog_sort_label: 'Sort',
      catalog_items_suffix: 'Items',
      catalog_empty_title: 'No matching items found',
      catalog_empty_desc: 'Try searching with another keyword, category, or reset your active filters.',
      catalog_reset_btn: 'Reset All Filters',
      btn_view_details: 'View Details',
      btn_add_cart: 'Add Demo Supply',
      btn_demo_ref_only: 'Demo Ref Only',
      btn_out_of_stock: 'Out of Demo Stock',
      compare_pill: 'Live Market Price Transparency (Demo)',
      compare_heading: 'Compare Pre-Disaster & Market Prices Side by Side',
      compare_desc: 'Select any of the 50 items to compare FAIR MED pre-disaster locked demo pricing against benchmark retail channels.',
      compare_choose_label: 'Choose Item to Compare (50 Entries)',
      compare_quick_label: 'Quick-Select Items',
      why_pill: 'Our Healthcare Promise',
      why_heading_1: 'Why Choose',
      why_desc: 'Built for the SDG Innovation Challenge 2026 to demonstrate how transparent pre-disaster price records protect families from price gouging during emergencies.',
      disaster_card_badge: 'Admin-Controlled Disaster Mode',
      disaster_card_title: 'Guaranteed Fair Pricing Even in Natural Disasters',
      disaster_status_inactive: 'Disaster Mode is currently INACTIVE (Standard Demo Mode). Only verified administrators can activate Disaster Mode with official verification details.',
      disaster_status_active: 'DISASTER MODE ACTIVE — Admin-Controlled Price Lock Enabled',
      billing_pill: 'Interactive Prototype Checkout (Non-Medicine Supplies Only)',
      billing_heading: 'Demo Cart, Delivery Address & Order Confirmation',
      billing_desc: 'Test the end-to-end database-backed demo checkout using permitted first-aid & healthcare supplies. Educational prototype only — no real payment or real delivery occurs.',
      billing_step1_title: 'Your Permitted Demo Supplies',
      billing_step2_title: 'Prototype Delivery Address',
      billing_step3_title: 'Educational Prototype Notice',
      billing_confirm_btn: 'Place Demo Order & Save to Database',
      orders_pill: 'Database-Backed Order Tracking',
      orders_heading: 'Track Demo Order & Customer History',
      orders_desc: 'Sign in with Google to view your saved demo order history, or look up any demo order using its Order ID and phone number.',
      footer_advisory_title: 'Educational Prototype Notice',
      footer_advisory_body: 'FAIR MED is an educational prototype built for the SDG Innovation Challenge 2026. No real medicine purchases, prescription processing, payments, or real deliveries occur on this website.'
    },
    hi: {
      brand_subtitle: 'शून्य आपदा मूल्य वृद्धि',
      nav_explore: 'कैटलॉग',
      nav_compare: 'तुलना करें',
      nav_why: 'फेयर मेड क्यों',
      nav_billing: 'डेमो चेकआउट',
      nav_orders: 'मेरे ऑर्डर',
      nav_admin: 'एडमिन',
      nav_cart: 'कार्ट',
      auth_signin: 'गूगल साइन इन',
      auth_guest: 'अतिथि मोड',
      auth_signout: 'साइन आउट',
      hero_pill: '0% सर्ज प्राइसिंग · शैक्षिक SDG 2026 प्रोटोटाइप',
      hero_title_1: 'बिना आपदा मूल्य वृद्धि के',
      hero_title_2: 'सुलभ स्वास्थ्य सेवा।',
      hero_desc: '50 पारदर्शी डेमो स्वास्थ्य उत्पादों को देखें — आपदा-पूर्व संदर्भ कीमतों की तुलना करें और अनुमत फर्स्ट-एड व मेडिकल सप्लाई के लिए इंटरैक्टिव डेमो चेकआउट का परीक्षण करें।',
      hero_search_ph: '50 सप्लाई और डेमो दवाओं में खोजें (जैसे Gauze, Oximeter, Paracetamol)...',
      hero_search_btn: 'खोजें',
      hero_cta_explore: '50 उत्पाद देखें',
      hero_cta_compare: 'कीमतों की तुलना करें',
      stat_1_label: 'डेमो कैटलॉग आइटम',
      stat_2_label: 'आपदा सर्ज प्राइसिंग',
      stat_3_label: 'डेमो बचत (बेंचमार्क पर)',
      stat_4_label: 'आपदा-प्रतिरोधी मॉडल',
      catalog_pill: 'एकल-स्रोत 50-आइटम डेमो कैटलॉग',
      catalog_heading: 'सभी 50 स्वास्थ्य और फर्स्ट-एड आइटम देखें',
      catalog_desc: '30 अनुमत फर्स्ट-एड और स्वास्थ्य सप्लाई इंटरैक्टिव डेमो चेकआउट के लिए उपलब्ध हैं। 20 दवा प्रविष्टियाँ केवल शैक्षिक डेमो संदर्भ के लिए हैं (कोई दवा बिक्री या प्रिस्क्रिप्शन नहीं)।',
      catalog_search_ph: 'उत्पाद का नाम, विवरण, SKU या श्रेणी से खोजें...',
      catalog_sort_label: 'क्रमबद्ध करें',
      catalog_items_suffix: 'आइटम',
      catalog_empty_title: 'कोई मेल खाता उत्पाद नहीं मिला',
      catalog_empty_desc: 'कृपया किसी अन्य शब्द या श्रेणी से खोजें, या फ़िल्टर रीसेट करें।',
      catalog_reset_btn: 'सभी फ़िल्टर रीसेट करें',
      btn_view_details: 'विवरण देखें',
      btn_add_cart: 'डेमो कार्ट में जोड़ें',
      btn_demo_ref_only: 'केवल डेमो संदर्भ',
      btn_out_of_stock: 'डेमो स्टॉक समाप्त',
      compare_pill: 'लाइव मार्केट मूल्य पारदर्शिता (डेमो)',
      compare_heading: 'आपदा-पूर्व और बाज़ार कीमतों की तुलना करें',
      compare_desc: 'किसी भी 50 आइटम को चुनें और FAIR MED की आपदा-पूर्व लॉक डेमो कीमत की तुलना बेंचमार्क चैनलों से करें।',
      compare_choose_label: 'तुलना के लिए आइटम चुनें (50 प्रविष्टियाँ)',
      compare_quick_label: 'त्वरित चयन आइटम',
      why_pill: 'हमारा स्वास्थ्य संकल्प',
      why_heading_1: 'क्यों चुनें',
      why_desc: 'SDG इनोवेशन चैलेंज 2026 के लिए निर्मित — यह दर्शाने हेतु कि पारदर्शी आपदा-पूर्व मूल्य रिकॉर्ड आपातकाल में परिवारों को अधिक कीमत से कैसे बचाते हैं।',
      disaster_card_badge: 'एडमिन-नियंत्रित आपदा मोड',
      disaster_card_title: 'प्राकृतिक आपदाओं में भी उचित मूल्य की गारंटी',
      disaster_status_inactive: 'आपदा मोड वर्तमान में निष्क्रिय है (मानक डेमो मोड)। केवल सत्यापित एडमिन ही आधिकारिक विवरण के साथ आपदा मोड सक्रिय कर सकते हैं।',
      disaster_status_active: 'आपदा मोड सक्रिय — एडमिन-नियंत्रित मूल्य लॉक चालू',
      billing_pill: 'इंटरैक्टिव प्रोटोटाइप चेकआउट (केवल गैर-दवा सप्लाई)',
      billing_heading: 'डेमो कार्ट, डिलीवरी पता और ऑर्डर पुष्टि',
      billing_desc: 'अनुमत फर्स्ट-एड और स्वास्थ्य सप्लाई के साथ डेटाबेस-आधारित डेमो चेकआउट का परीक्षण करें। यह केवल एक शैक्षिक प्रोटोटाइप है — कोई वास्तविक भुगतान या डिलीवरी नहीं होती।',
      billing_step1_title: 'आपकी अनुमत डेमो सप्लाई',
      billing_step2_title: 'प्रोटोटाइप डिलीवरी पता',
      billing_step3_title: 'शैक्षिक प्रोटोटाइप सूचना',
      billing_confirm_btn: 'डेमो ऑर्डर करें और डेटाबेस में सहेजें',
      orders_pill: 'डेटाबेस-आधारित ऑर्डर ट्रैकिंग',
      orders_heading: 'डेमो ऑर्डर ट्रैक करें और ऑर्डर इतिहास देखें',
      orders_desc: 'अपना सहेजा गया डेमो ऑर्डर इतिहास देखने के लिए गूगल से साइन इन करें, या ऑर्डर आईडी और फ़ोन नंबर से किसी भी डेमो ऑर्डर की स्थिति जांचें।',
      footer_advisory_title: 'शैक्षिक प्रोटोटाइप सूचना',
      footer_advisory_body: 'FAIR MED, SDG इनोवेशन चैलेंज 2026 के लिए बनाया गया एक शैक्षिक प्रोटोटाइप है। इस वेबसाइट पर कोई वास्तविक दवा खरीद, प्रिस्क्रिप्शन प्रोसेसिंग, भुगतान या वास्तविक डिलीवरी नहीं होती है।'
    }
  };

  let currentLang = 'en';

  function loadLanguage() {
    try {
      const saved = localStorage.getItem('fairmed_lang');
      if (saved === 'en' || saved === 'hi') currentLang = saved;
    } catch (_) {}
    return currentLang;
  }

  function setLanguage(lang) {
    if (lang !== 'en' && lang !== 'hi') return currentLang;
    currentLang = lang;
    try { localStorage.setItem('fairmed_lang', lang); } catch (_) {}
    document.documentElement.lang = lang;
    applyTranslations();
    return currentLang;
  }

  function t(key) {
    return (TRANSLATIONS[currentLang] && TRANSLATIONS[currentLang][key]) || TRANSLATIONS.en[key] || key;
  }

  function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      const val = t(key);
      if (val) el.textContent = val;
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      const val = t(key);
      if (val) el.setAttribute('placeholder', val);
    });
  }

  globalScope.FAIRMED_I18N = {
    TRANSLATIONS,
    getLang: () => currentLang,
    loadLanguage,
    setLanguage,
    t,
    applyTranslations
  };
})(typeof window !== 'undefined' ? window : globalThis);

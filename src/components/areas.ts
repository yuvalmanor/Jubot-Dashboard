/**
 * Every area of the system, in the order it is offered. The home page's grid and
 * the side navigation both read this list, so the two can never disagree about
 * what exists or what it is called.
 */
export const AREAS = [
  { key: "balance", title: "מאזן הכנסות-הוצאות", note: "שנה שלמה, רישום חודשי, מגמות", href: "/balance" },
  { key: "map", title: "מיפוי", note: "איפה הכסף נמצא עכשיו, וכמה בכל מקום", href: "/where-is-the-money" },
  { key: "net-worth", title: "שווי נטו", note: "מסלול, חשיפה למט״ח, הקצאה", href: "/net-worth" },
  { key: "projects", title: "נכסים ופרוייקטים", note: "רגלי מימון, הוצאות, יתרה", href: "/projects" },
  { key: "rsu", title: "מחשבון RSU", note: "מניות לפני ואחרי התקופה, מס", href: "/rsu" },
  { key: "savings", title: "חסכונות", note: "תוכניות חיסכון, ההפקדות של החודש", href: "/savings" },
  { key: "annual", title: "סיכום שנתי", note: "היכן הסתיימה השנה", href: "/annual" },
  { key: "settings", title: "הגדרות", note: "הנחות ויעדים של משק הבית", href: "/settings" },
] as const;

export type AreaKey = (typeof AREAS)[number]["key"];

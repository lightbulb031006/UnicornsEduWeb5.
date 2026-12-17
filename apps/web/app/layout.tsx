import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import Script from "next/script";
import { getUser } from "@/lib/auth-server";
import { THEME_STORAGE_KEY } from "@/dtos/theme.dto";
import "./globals.css";
import "katex/dist/katex.min.css";
import { Providers } from "./providers";

const themeBootScript = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var t=localStorage.getItem(k);if(t==="dark"||t==="light"||t==="pink"){document.documentElement.setAttribute("data-theme",t);}}catch(e){}})();`;

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Font tiếng Nhật kiểu 教科書体 (UD Digi Kyokasho N), chỉ chứa glyph Nhật (kana, kanji,
 * dấu câu CJK, full-width) và giới hạn bằng unicode-range: chữ Việt/Latin không đổi,
 * trang không có ký tự Nhật không tải file font. Không preload (~2MB/weight).
 */
const udKyokasho = localFont({
  src: [
    { path: "./fonts/UDDigiKyokashoN-R.jp.woff2", weight: "400", style: "normal" },
    { path: "./fonts/UDDigiKyokashoN-B.jp.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-jp",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  // Option next/font phải là literal (không dùng biến).
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+3000-30FF, U+31F0-31FF, U+3220-3243, U+3280-337F, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF",
    },
  ],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "UniEdu – Nền tảng quản lý giáo dục & luyện thi",
  description:
    "Quản lý lớp học, giáo án, học sinh và nhân sự trong một hệ thống duy nhất. Dành cho trung tâm luyện thi, bồi dưỡng văn hoá và lập trình.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const initialUser = await getUser();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${udKyokasho.variable}`}
      suppressHydrationWarning
    >
      <body className="antialiased">
        <Script
          id="ue-theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: themeBootScript }}
        />
        <Providers initialUser={initialUser}>{children}</Providers>
      </body>
    </html>
  );
}

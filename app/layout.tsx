import {projectTitle} from './title';
import type { Metadata, Viewport } from 'next';
import '../frontend/style.css';
import '../frontend/kiwi.css';
import '../frontend/cameras.css';

export const metadata: Metadata = {
  title: projectTitle,
  description: 'Mapas, cámaras, radio y noticias.',
  referrer: 'strict-origin-when-cross-origin'
};
export const viewport: Viewport = {themeColor:'#101b27'};
export default function Layout({children}: {children: React.ReactNode}) {
  return <html lang="es"><body>{children}</body></html>;
}

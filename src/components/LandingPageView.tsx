import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { 
  Users, 
  Stethoscope, 
  Calendar, 
  Store, 
  MapPin, 
  Lock, 
  CalendarDays,
  Smartphone,
  Download,
  QrCode,
  IdCard,
  BadgeCheck,
  Award
} from 'lucide-react';
import { MainTabType } from './MainMenuTabs';
import { Participant, SymposiumInfo } from '../types';
import { SYMPOSIUM_INFO } from '../data/symposiumData';
import { extractParticipantIdRegistrant } from '../data/participantData';
import {
  isCertificateCategoryReleased,
  resolveParticipantCertificates,
} from '../utils/certificateTemplates';
import { getThemePalette } from '../utils/themeColors';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface LandingPageViewProps {
  onSelectTab: (tab: MainTabType) => void;
  onOpenAdmin: () => void;
  onOpenInstallModal?: () => void;
  onOpenQRCodeModal?: () => void;
  onOpenParticipantLogin?: () => void;
  currentUser?: Participant;
  isParticipantLoggedIn?: boolean;
  speakerCount: number;
  workshopCount: number;
  symposiumCount: number;
  exhibitorCount: number;
  isAdminAuthenticated?: boolean;
  eventInfo?: SymposiumInfo;
}

export const LandingPageView: React.FC<LandingPageViewProps> = ({
  onSelectTab,
  onOpenAdmin,
  onOpenInstallModal,
  onOpenQRCodeModal,
  onOpenParticipantLogin,
  currentUser,
  isParticipantLoggedIn,
  speakerCount,
  workshopCount,
  symposiumCount,
  exhibitorCount,
  isAdminAuthenticated,
  eventInfo
}) => {
  const info: SymposiumInfo = eventInfo || SYMPOSIUM_INFO;
  const palette = getThemePalette(info);
  const { isInstallable, isInstalled, installApp } = usePWAInstall();
  const activeIdReg = extractParticipantIdRegistrant(currentUser);
  const resolvedIdCode = (activeIdReg || currentUser?.badgeId || currentUser?.id || '').trim();
  const [inlineQrUrl, setInlineQrUrl] = useState<string>('');
  const uploadedCertCount = info.certificateTemplates
    ? Object.values(info.certificateTemplates).filter((t) => Boolean(t?.templateUrl)).length
    : 0;
  const releasedUploadedCertCount = info.certificateTemplates
    ? Object.values(info.certificateTemplates).filter((t) => {
        if (!t?.templateUrl) return false;
        const cat: 'symposium' | 'workshop' =
          t.category === 'symposium' || t.templateKey === 'symposium' ? 'symposium' : 'workshop';
        return isCertificateCategoryReleased(cat, info);
      }).length
    : 0;
  const eligibleCertCount =
    isParticipantLoggedIn && currentUser
      ? resolveParticipantCertificates(currentUser, info).length
      : 0;

  useEffect(() => {
    if (!isParticipantLoggedIn || !resolvedIdCode) {
      setInlineQrUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(resolvedIdCode, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setInlineQrUrl(url);
      })
      .catch(() => {
        if (active) setInlineQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [isParticipantLoggedIn, resolvedIdCode]);

  const handleInstallTrigger = async () => {
    if (isInstallable) {
      const outcome = await installApp();
      if (outcome === 'unavailable' && onOpenInstallModal) {
        onOpenInstallModal();
      }
    } else if (onOpenInstallModal) {
      onOpenInstallModal();
    }
  };

  const eventMenus = [
    {
      id: 'speaker' as MainTabType,
      title: 'Daftar Speaker',
      subtitle: `${speakerCount} Narasumber & Pakar`,
      desc: 'Profil lengkap para narasumber, dokter spesialis, konsultan, dan topik paparan ilmiah.',
      icon: Users,
      color: 'blue',
      gradient: 'from-blue-600 to-indigo-700',
      badgeBg: 'bg-blue-100 text-blue-800',
      actionText: 'Lihat Daftar Narasumber',
      onClick: () => onSelectTab('speaker')
    },
    {
      id: 'workshop' as MainTabType,
      title: 'Jadwal Workshop',
      subtitle: `${workshopCount} Hands-On Skill Lab`,
      desc: 'Pelatihan teknis praktis intensif, USG POCUS, simulasi ACLS, dan sertifikasi skill klinis.',
      icon: Stethoscope,
      color: 'emerald',
      gradient: 'from-emerald-600 to-teal-700',
      badgeBg: 'bg-emerald-100 text-emerald-800',
      actionText: 'Buka Jadwal Workshop',
      onClick: () => onSelectTab('workshop')
    },
    {
      id: 'symposium' as MainTabType,
      title: 'Jadwal Symposium',
      subtitle: `${symposiumCount} Sesi Terjadwal`,
      desc: 'Susunan lengkap Plenary Keynote, Simposium Paralel Hari I & II, serta sesi diskusi panel.',
      icon: Calendar,
      color: 'indigo',
      gradient: 'from-indigo-600 to-slate-800',
      badgeBg: 'bg-indigo-100 text-indigo-800',
      actionText: 'Buka Jadwal Ilmiah',
      onClick: () => onSelectTab('symposium')
    },
    {
      id: 'pameran' as MainTabType,
      title: 'Pameran Medis',
      subtitle: `${exhibitorCount} Booth Industri & Alkes`,
      desc: 'Eksplorasi inovasi farmasi terbaru, alat diagnostik canggih, AI kesehatan, dan demo produk.',
      icon: Store,
      color: 'amber',
      gradient: 'from-amber-600 to-orange-700',
      badgeBg: 'bg-amber-100 text-amber-800',
      actionText: 'Kunjungi Pameran',
      onClick: () => onSelectTab('pameran')
    },
    {
      id: 'venue' as MainTabType,
      title: 'Denah & Venue',
      subtitle: 'Peta Interaktif Gedung',
      desc: `Navigasi ruangan ballroom, hall simposium, ruang workshop, dan fasilitas di ${info.location}.`,
      icon: MapPin,
      color: 'rose',
      gradient: 'from-rose-600 to-pink-700',
      badgeBg: 'bg-rose-100 text-rose-800',
      actionText: 'Lihat Denah Lokasi',
      onClick: () => onSelectTab('venue')
    },
    {
      id: 'sertifikat' as MainTabType,
      title: 'E-Sertifikat',
      subtitle:
        eligibleCertCount > 0
          ? `${eligibleCertCount} Siap Unduh`
          : releasedUploadedCertCount > 0
          ? 'Unduh PDF & PNG'
          : uploadedCertCount > 0
          ? 'Belum Dibagikan'
          : 'Simposium & Workshop',
      desc: 'Unduh E-Sertifikat resmi Simposium, Workshop, atau Bundling sesuai tiket yang Anda ikuti.',
      icon: Award,
      color: 'amber',
      gradient: 'from-amber-500 to-yellow-600',
      badgeBg:
        eligibleCertCount > 0
          ? 'bg-emerald-100 text-emerald-800 font-black'
          : 'bg-amber-100 text-amber-900 font-bold',
      actionText: 'Unduh Sertifikat',
      onClick: () => onSelectTab('sertifikat')
    },
    {
      id: 'install-app' as any,
      title: 'Install Aplikasi',
      subtitle: isInstalled ? 'Sudah Terpasang' : 'Android & iOS (PWA)',
      desc: 'Pasang aplikasi ke layar utama HP (Home Screen) untuk akses cepat layar penuh dan mode offline.',
      icon: Smartphone,
      color: 'emerald',
      gradient: 'from-emerald-700 to-teal-800',
      badgeBg: isInstalled ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-400 text-slate-950 font-black',
      actionText: 'Install ke HP',
      onClick: () => onOpenInstallModal && onOpenInstallModal()
    },
    ...(isAdminAuthenticated && onOpenQRCodeModal
      ? [
          {
            id: 'app-qrcode' as any,
            title: 'QR Code Aplikasi',
            subtitle: 'Scan & Unduh Poster',
            desc: 'Tampilkan, bagikan, atau unduh QR Code resmi untuk membuka aplikasi langsung dari kamera HP.',
            icon: QrCode,
            color: 'indigo',
            gradient: 'from-sky-600 to-indigo-700',
            badgeBg: 'bg-sky-100 text-sky-800',
            actionText: 'Buka QR Aplikasi',
            onClick: () => onOpenQRCodeModal()
          }
        ]
      : []),
    {
      id: 'admin' as MainTabType,
      title: 'Admin Page',
      subtitle: isAdminAuthenticated ? 'Admin Aktif (Terautentikasi)' : 'Perlu Login Panitia',
      desc: 'Kelola jadwal simposium & workshop, data pembicara, ruangan, peserta, dan pengaturan event.',
      icon: Lock,
      color: 'slate',
      gradient: 'from-slate-800 to-slate-950',
      badgeBg: isAdminAuthenticated ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-amber-400 text-slate-950 font-bold',
      actionText: isAdminAuthenticated ? 'Masuk ke Panel Admin' : 'Login ke Admin Page',
      onClick: onOpenAdmin
    }
  ];

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 py-3 sm:py-4 space-y-4">
      
      {/* Event Header Showcase Banner with dynamic palette matching event logo */}
      <section className={`bg-gradient-to-br ${palette.headerFrom} to-slate-950 text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-white/10 relative overflow-hidden`}>
        {/* Ambient subtle glow background */}
        <div 
          className="absolute top-0 right-0 w-80 h-80 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20 opacity-20"
          style={{ backgroundColor: palette.primaryHex }}
        ></div>
        <div 
          className="absolute bottom-0 left-0 w-60 h-60 rounded-full blur-3xl pointer-events-none -ml-20 -mb-20 opacity-15"
          style={{ backgroundColor: palette.accentHex }}
        ></div>

        <div className="relative z-10 space-y-3.5">
          
          {/* Event Identity & Title at the Top */}
          <div className="flex items-center gap-3.5">
            {info.logoUrl ? (
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white p-1.5 border border-white/20 shadow-md shrink-0 flex items-center justify-center overflow-hidden">
                <img
                  key={info.logoUrl}
                  src={info.logoUrl}
                  alt={info.title}
                  className="w-full h-full object-contain"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    (e.target as HTMLElement).style.display = 'none';
                  }}
                />
              </div>
            ) : null}

            <div className="space-y-0.5 min-w-0">
              <span style={{ color: palette.accentHex }} className="text-[11px] font-extrabold uppercase tracking-widest block leading-snug">
                {info.organizer}
              </span>
              <h1 className="text-lg sm:text-2xl font-black tracking-tight text-white leading-snug">
                {info.title}
              </h1>
              <p className="text-xs text-slate-300 max-w-2xl leading-normal line-clamp-2 sm:line-clamp-1">
                {info.theme}
              </p>
            </div>
          </div>

          {/* Dates, Venue & Current Identified Participant */}
          <div className="flex flex-wrap items-center justify-center gap-2 border-t border-white/10 pt-2">
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-xs font-bold border border-amber-500/40 flex items-center gap-1.5 shadow-2xs">
              <CalendarDays className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{info.dateString || `${info.dates.day1} - ${info.dates.day2.split(', ')[1] || info.dates.day2}`}</span>
            </span>

            <div className="flex items-center gap-1.5 text-xs text-slate-200 font-medium bg-white/5 px-2.5 py-1 rounded-lg border border-white/10">
              <MapPin className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{info.location}</span>
            </div>

            {onOpenParticipantLogin && (
              <button
                type="button"
                onClick={onOpenParticipantLogin}
                className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-lg border transition-all cursor-pointer shadow-2xs ${
                  isParticipantLoggedIn && currentUser
                    ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border-emerald-400/50'
                    : 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border-sky-400/50'
                }`}
              >
                {isParticipantLoggedIn && currentUser ? (
                  <>
                    <BadgeCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate max-w-[200px]">
                      {currentUser.name}
                      {activeIdReg ? ` • ${activeIdReg}` : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <IdCard className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    <span>Login Peserta (Id_registrant)</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Grid Menu-Menu Event - 3 items per row like a mobile app (3 columns grid) */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3.5 lg:gap-4">
        {eventMenus.map((item) => {
          const Icon = item.icon;
          const isAdminCard = item.id === 'admin';
          const isInstallCard = item.id === ('install-app' as any);

          return (
            <button
              type="button"
              key={item.id}
              onClick={item.onClick}
              className={`group cursor-pointer rounded-xl sm:rounded-2xl p-2.5 sm:p-4 border text-center flex flex-col items-center justify-between transition-all duration-200 hover:shadow-md hover:-translate-y-0.5 relative overflow-hidden active:scale-95 min-h-[125px] sm:min-h-[160px] ${
                isAdminCard
                  ? 'bg-slate-900 text-white border-slate-800 hover:border-amber-400/50'
                  : 'bg-white text-slate-900 border-slate-200 hover:border-blue-400 shadow-2xs'
              }`}
            >
              {/* Top/Center Icon with notification/badge */}
              <div className="flex flex-col items-center space-y-1.5 sm:space-y-2 w-full">
                <div className="relative">
                  {isInstallCard && info.logoUrl ? (
                    <div className="w-11 h-11 sm:w-13 sm:h-13 rounded-2xl bg-white p-1 border-2 border-emerald-500/70 shadow-sm flex items-center justify-center overflow-hidden transition-transform group-hover:scale-108">
                      <img
                        src={info.logoUrl}
                        alt={info.title}
                        className="w-full h-full object-contain rounded-xl"
                        referrerPolicy="no-referrer"
                      />
                      <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs border border-white">
                        <Download className="w-3 h-3" />
                      </span>
                    </div>
                  ) : (
                    <div className={`w-11 h-11 sm:w-13 sm:h-13 rounded-2xl flex items-center justify-center shadow-xs transition-transform group-hover:scale-108 ${
                      isAdminCard
                        ? 'bg-amber-400 text-slate-950'
                        : `bg-gradient-to-br ${item.gradient} text-white shadow-sm`
                    }`}>
                      <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
                    </div>
                  )}
                </div>

                {/* Title & Subtitle */}
                <div className="w-full px-0.5">
                  <h3 className={`text-xs sm:text-sm font-extrabold tracking-tight leading-tight transition-colors line-clamp-2 ${
                    isAdminCard ? 'text-white group-hover:text-amber-400' : 'text-slate-900 group-hover:text-blue-600'
                  }`}>
                    {item.title}
                  </h3>
                  <p className="hidden sm:block text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                    {item.desc}
                  </p>
                </div>
              </div>

              {/* Bottom Chip / Badge Indicator */}
              <div className="mt-1.5 sm:mt-2 w-full flex justify-center">
                <span className={`px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-full text-[9px] sm:text-[10px] font-bold truncate max-w-full block ${item.badgeBg}`}>
                  {item.subtitle}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Mobile App (PWA) Installer Banner */}
      {!isInstalled && (
        <div className="bg-gradient-to-r from-emerald-950 via-emerald-900 to-slate-900 rounded-2xl p-4 sm:p-5 text-white shadow-md border border-emerald-700/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-white p-1 border-2 border-amber-400 shadow-md flex items-center justify-center shrink-0 overflow-hidden">
              <img
                src={info.logoUrl || './pwa-192x192.png'}
                alt={info.title}
                className="w-full h-full object-contain rounded-xl"
                referrerPolicy="no-referrer"
              />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[10px] font-extrabold uppercase tracking-wider mb-0.5">
                <Smartphone className="w-3 h-3" />
                Tersedia Versi Aplikasi Mobile
              </div>
              <h3 className="text-sm sm:text-base font-extrabold text-white">
                Pasang Aplikasi {info.title} di Smartphone Anda
              </h3>
              <p className="text-xs text-emerald-100/80 mt-0.5">
                Akses jadwal simposium, rundown workshop, dan denah venue lebih cepat dari layar utama HP (Android &amp; iPhone) dengan ikon resmi logo event.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={handleInstallTrigger}
              className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{isInstallable ? 'Install Aplikasi (1-Klik)' : 'Buka Installer Mobile'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Simple Footer Event Info */}
      <div className="text-center pt-4 pb-2 border-t border-slate-200 text-xs text-slate-500 space-y-1">
        <p className="font-semibold text-slate-700">
          {info.title} • {info.organizer}
        </p>
        <p className="text-[11px] text-slate-500">
          Diselenggarakan di {info.location} ({info.city || 'Jakarta'}).
        </p>
      </div>

    </div>
  );
};

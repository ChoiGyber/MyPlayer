import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

type UpdateInfo = {
  version: string;
  notes: string;
  canInstall: boolean;
};

type UpdateProgress = {
  downloaded: number;
  total: number | null;
};

type Language = 'ko' | 'en';

type Phase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'downloading'; info: UpdateInfo; percent: number | null }
  | { kind: 'installing'; info: UpdateInfo }
  | { kind: 'error'; message: string };

type UpdateOptions = {
  /** 설치 직전에 재생 위치를 저장하고 mpv 상태 확인을 멈춘다. */
  beforeInstall: () => Promise<void>;
};

const TEXT = {
  ko: {
    button: '업데이트',
    buttonAvailable: '새 버전',
    title: '업데이트',
    close: '닫기',
    current: '현재 버전',
    checking: '새 버전을 확인하는 중입니다...',
    latest: '최신 버전을 사용하고 있습니다.',
    available: '새 버전을 사용할 수 있습니다',
    downloading: '내려받는 중입니다',
    installing: '설치하는 중입니다. 잠시 후 앱이 다시 시작됩니다.',
    manual: '이 설치 방식은 앱 안에서 업데이트할 수 없습니다. 내려받기 페이지에서 새 버전을 설치해 주세요.',
    update: '지금 업데이트',
    openPage: '내려받기 페이지 열기',
    check: '업데이트 확인',
    retry: '다시 확인',
    auto: '시작할 때 새 버전 확인 (GitHub에 접속합니다)',
    'check-failed': '새 버전을 확인하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
    'download-failed': '업데이트를 내려받지 못했습니다. 잠시 후 다시 시도해 주세요.',
    'signature-invalid': '업데이트 파일의 서명을 확인할 수 없어 설치하지 않았습니다.',
    'install-failed': '업데이트를 설치하지 못했습니다. 내려받기 페이지에서 직접 설치해 주세요.',
    'not-ready': '업데이트 정보가 없습니다. 다시 확인해 주세요.',
  },
  en: {
    button: 'Update',
    buttonAvailable: 'New version',
    title: 'Update',
    close: 'Close',
    current: 'Current version',
    checking: 'Checking for a new version...',
    latest: 'You are using the latest version.',
    available: 'A new version is available',
    downloading: 'Downloading',
    installing: 'Installing. The app will restart shortly.',
    manual: 'This installation cannot update itself. Install the new version from the download page.',
    update: 'Update now',
    openPage: 'Open download page',
    check: 'Check for updates',
    retry: 'Check again',
    auto: 'Check for a new version at startup (connects to GitHub)',
    'check-failed': 'Could not check for a new version. Check your internet connection and try again.',
    'download-failed': 'Could not download the update. Try again later.',
    'signature-invalid': 'The update was not installed because its signature could not be verified.',
    'install-failed': 'Could not install the update. Install it from the download page.',
    'not-ready': 'No update information. Check again.',
  },
} as const;

type TextKey = keyof typeof TEXT.ko;

export const updateButtonHtml =
  '<button class="titlebar-button ghost" id="open-update" type="button">업데이트</button>';

export const autoUpdateCheckHtml = `
  <label class="update-auto">
    <input type="checkbox" data-auto-update />
    <span data-auto-update-label></span>
  </label>
`;

export const updateModalHtml = `
  <div class="shortcut-modal hidden" id="update-modal" role="dialog" aria-modal="true" aria-labelledby="update-title">
    <div class="shortcut-modal-card">
      <div class="sidebar-heading">
        <h2 id="update-title"></h2>
        <button class="text-button" id="close-update" type="button"></button>
      </div>
      <p class="update-version" id="update-version"></p>
      <p class="update-message" id="update-message" role="status"></p>
      <pre class="update-notes hidden" id="update-notes"></pre>
      <progress class="update-progress hidden" id="update-progress" max="100"></progress>
      <div class="update-actions">
        <button class="primary-button" id="update-action" type="button"></button>
      </div>
      ${autoUpdateCheckHtml}
    </div>
  </div>
`;

export function initUpdate({ beforeInstall }: UpdateOptions) {
  const find = <T extends HTMLElement>(id: string): T => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`missing element: ${id}`);
    return element as T;
  };

  const modal = find('update-modal');
  const openButton = find<HTMLButtonElement>('open-update');
  const closeButton = find<HTMLButtonElement>('close-update');
  const title = find('update-title');
  const version = find('update-version');
  const message = find('update-message');
  const notes = find('update-notes');
  const progress = find<HTMLProgressElement>('update-progress');
  const action = find<HTMLButtonElement>('update-action');
  const autoChecks = document.querySelectorAll<HTMLInputElement>('[data-auto-update]');
  const autoLabels = document.querySelectorAll<HTMLElement>('[data-auto-update-label]');

  let phase: Phase = { kind: 'idle' };
  let language: Language = 'ko';
  let currentVersion = '';

  const t = (key: TextKey): string => TEXT[language][key];
  const isBusy = () => ['checking', 'downloading', 'installing'].includes(phase.kind);

  function setPhase(next: Phase): void {
    phase = next;
    render();
  }

  function render(): void {
    const info = 'info' in phase ? phase.info : null;

    openButton.textContent = info ? t('buttonAvailable') : t('button');
    openButton.classList.toggle('has-update', info !== null);
    title.textContent = t('title');
    closeButton.textContent = t('close');
    version.textContent = `${t('current')}: ${currentVersion}`;
    autoLabels.forEach((label) => {
      label.textContent = t('auto');
    });

    message.textContent = describe();
    // 릴리즈 설명은 외부에서 받은 내용이므로 HTML로 해석하지 않는다.
    notes.textContent = info?.notes ?? '';
    notes.classList.toggle('hidden', !info?.notes);

    progress.classList.toggle('hidden', phase.kind !== 'downloading');
    if (phase.kind === 'downloading' && phase.percent !== null) {
      progress.value = phase.percent;
    } else {
      progress.removeAttribute('value');
    }

    action.disabled = isBusy();
    action.textContent = actionLabel();
  }

  function describe(): string {
    switch (phase.kind) {
      case 'idle':
        return '';
      case 'checking':
        return t('checking');
      case 'latest':
        return t('latest');
      case 'available':
        return phase.info.canInstall
          ? `${t('available')}: ${phase.info.version}`
          : `${t('available')}: ${phase.info.version}\n${t('manual')}`;
      case 'downloading':
        return phase.percent === null
          ? `${t('downloading')}...`
          : `${t('downloading')}: ${phase.percent}%`;
      case 'installing':
        return t('installing');
      case 'error':
        return phase.message;
    }
  }

  function actionLabel(): string {
    if (phase.kind === 'error') return t('retry');
    if (!('info' in phase)) return t('check');
    return phase.info.canInstall ? t('update') : t('openPage');
  }

  function showError(error: unknown, fallback: TextKey): void {
    const key = typeof error === 'string' && error in TEXT.ko ? (error as TextKey) : fallback;
    setPhase({ kind: 'error', message: t(key) });
  }

  async function check(): Promise<void> {
    if (isBusy()) return;
    setPhase({ kind: 'checking' });
    try {
      const info = await invoke<UpdateInfo | null>('check_update');
      setPhase(info ? { kind: 'available', info } : { kind: 'latest' });
    } catch (error) {
      showError(error, 'check-failed');
    }
  }

  async function install(info: UpdateInfo): Promise<void> {
    setPhase({ kind: 'downloading', info, percent: null });
    const unlisten = await listen<UpdateProgress>('update-progress', ({ payload }) => {
      if (phase.kind !== 'downloading' || !payload.total) return;
      const percent = Math.min(100, Math.round((payload.downloaded / payload.total) * 100));
      if (percent !== phase.percent) setPhase({ kind: 'downloading', info, percent });
    });

    try {
      await invoke('download_update');
      setPhase({ kind: 'installing', info });
      await beforeInstall();
      await invoke('install_update');
    } catch (error) {
      showError(error, 'install-failed');
    } finally {
      unlisten();
    }
  }

  function close(): void {
    // 설치가 시작된 뒤에는 앱이 곧 종료되므로 닫지 않는다.
    if (phase.kind !== 'installing') modal.classList.add('hidden');
  }

  openButton.addEventListener('click', () => {
    modal.classList.remove('hidden');
    closeButton.focus();
    if (phase.kind === 'idle' || phase.kind === 'latest' || phase.kind === 'error') void check();
  });
  closeButton.addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  // 창이 열려 있는 동안에는 재생 단축키가 동작하지 않게 한다.
  modal.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') close();
  });
  action.addEventListener('click', () => {
    if (phase.kind !== 'available') {
      void check();
    } else if (phase.info.canInstall) {
      void install(phase.info);
    } else {
      void invoke('open_release_page').catch(() => showError(null, 'install-failed'));
    }
  });
  autoChecks.forEach((input) => {
    input.addEventListener('change', () => {
      const enabled = input.checked;
      autoChecks.forEach((other) => {
        other.checked = enabled;
      });
      void invoke('set_auto_update_check', { enabled }).catch(() => {
        autoChecks.forEach((other) => {
          other.checked = !enabled;
        });
      });
    });
  });

  return {
    applySettings(settings: { language: Language; version: string; autoUpdateCheck: boolean }): void {
      language = settings.language;
      currentVersion = settings.version;
      autoChecks.forEach((input) => {
        input.checked = settings.autoUpdateCheck;
      });
      render();
    },
    /** 시작할 때 조용히 확인한다. 새 버전이 있으면 버튼으로만 알린다. */
    async checkQuietly(): Promise<void> {
      await check();
      if (phase.kind === 'error') setPhase({ kind: 'idle' });
    },
  };
}

import {Entry} from './Entry';
import { useState } from 'react';

export function launchedFromHome() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function InstallSteps() {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return <ol>
    {apple ? <>
      <li>在 Safari 打开此页，点「共享」。也可以从页面菜单找到它。</li>
      <li>选「添加到主屏幕」。若有「作为网页 App 打开」，请开启，再点「添加」。</li>
    </> : <li>打开浏览器菜单，选择「安装应用」或「添加到主屏幕」，按提示确认。</li>}
    <li>回到桌面，点「启动器」图标，开始第一件事。</li>
  </ol>;
}

export function FirstUse({ focus }: { focus: () => void }) {
  const [install, setInstall] = useState(() => {
    if (launchedFromHome()) return false;
    try { return !localStorage.getItem('launcher-install-skipped'); }
    catch { return true; }
  });
  function skip() {
    try { localStorage.setItem('launcher-install-skipped', '1'); }
    catch { /* The current visit can continue without persistent preferences. */ }
    setInstall(false);
    focus();
  }
  return <section className="first-use" aria-labelledby="welcome-title">
    <img src="./icons/icon-192.png" width="48" height="48" alt="" />
    <h2 id="welcome-title">{install ? '先把启动器放到桌面' : '先从一件小事开始'}</h2>
    {install ? <>
      <InstallSteps />
      <p>任务保存在本机。建议从桌面打开后再记录，避免两处数据分开。</p>
      <button className="text-button" onClick={skip}>先在浏览器试用 →</button>
    </> : <>
      <p>写一件事，点 ＋ 添加，再点「开始」。</p>
      <dl>
        <dt>分步骤</dt><dd>点任务标题，选「自己分步」，做完一步再接下一步。</dd>
        <dt>卡住了</dt><dd>点「我卡住了」，挑一个能动手的小步骤。</dd>
        <dt>被打断</dt><dd>临时插入另一件事，做完就能回到原任务。</dd>
        <dt>想歇会</dt><dd>点「暂时离开」，写下回来先做什么。</dd>
      </dl>
    </>}
  </section>;
}

export function Feedback({ status, version }: { status: string; version: string }) {
  const [note, setNote] = useState('');
  const [result, setResult] = useState('');
  const report = `启动器 ${version} · ${launchedFromHome() ? '桌面' : '浏览器'} · ${status}\n${note.trim()}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setResult('已复制，请粘贴给邀请你试用的人。');
    } catch {
      setResult('请长按下方文字，手动复制给邀请你试用的人。');
    }
  }
  return <details className="feedback">
    <summary>试用反馈 · {version}</summary>
    <p>写下操作和遇到的问题。复制时会附上版本、打开方式和连接状态。</p>
    <Entry rows={3} aria-label="试用反馈" placeholder="我点了…，原本想…，结果…" value={note}
      onChange={event => { setNote(event.target.value); setResult(''); }} />
    <button className="secondary-button full-width" disabled={!note.trim()} onClick={copy}>复制反馈</button>
    {result && <><p role="status">{result}</p><pre>{report}</pre></>}
  </details>;
}

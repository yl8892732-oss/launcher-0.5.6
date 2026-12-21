import { letterState,cancelIfCurrent, pushDevice, pushPlans, recordPush, type Device, type PushPlan } from './storage';

async function request(path: string, device?: Device, data?: unknown) {
  const response = await fetch('/api/reminders/' + path, {
    cache: 'no-store', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12000),
    ...(device ? { method: 'POST', headers: { Authorization: 'Bearer ' + device.secret,
      'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  });
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('当前站点未配置推送服务');
  return { ok: response.ok, status:response.status, data: await response.json() };
}

export async function getConfig() {
  if (!('Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator)) return '';
  const result = await request('config');
  return result.ok && /^[\w-]{87}$/.test(result.data.publicKey) ? result.data.publicKey as string : '';
}

// Call directly from a button. Never prompt from startup or automatic retries.
export async function registerDevice(publicKey:string) {
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') throw new Error('通知权限未开启，可在系统设置中允许通知');
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw new Error('应用尚未就绪，请重新打开');
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  const device = await pushDevice(true);
  if (!device) throw new Error('无法保存本机凭据');
  const result = await request('register', device, { deviceId: device.id, subscription: subscription.toJSON() });
  if (!result.ok || result.data.registered !== true) throw new Error('订阅注册失败，请检查 iPhone 主屏幕安装与推送配置');
  return device;
}


export async function letterSchedule(minute?:number|null):Promise<number|null> {
  const device=await pushDevice(false);
  if(!device) return null;
  const result=await request('letters/'+device.id, device, {minute});
  if(result.status===401 && minute==null) return null;
  if(!result.ok) throw new Error('无法确认来信设置，请联网重试');
  return result.data.minute;
}

async function sync(plan: PushPlan, device: Device) {
  const { due, revision } = plan;
  try {
    const result = await request('plans/' + device.id + '/' + plan.id, device,
      { revision, action: due === null ? 'cancel' : 'schedule', remindAt: due });
    if (result.ok && result.data.revision === revision && result.data.due === due &&
        ['queued','cancelled','accepted','expired','failed','sending'].includes(result.data.state)) {
      await recordPush(plan, result.data.state, false);
    } else if (plan.pending && result.data.error === 'past_reminder') {
      // A delayed reschedule must still revoke any previous future reminder.
      await cancelIfCurrent(plan);
    } else if (plan.pending) {
      const register = ['resubscribe','unauthorized'].includes(result.data.error);
      await recordPush(plan, register ? 'resubscribe' : 'error', true);
    }
  } catch {
    // Keep durable pending commands for reconnect. A transport error is not an acknowledgement.
  }
}

let queue = Promise.resolve();
export function syncPush() {
  const run = queue.then(async () => {
    const plans = await pushPlans();
    if(!navigator.onLine)return;
    const letter=await letterState();
    if(letter?.pending){
      const desired=letter.enabled?letter.minute:null;
      try{
        if(await letterSchedule(desired)===desired)await letterState(letter.id);
      }catch{/* Keep the change pending without blocking deadline cancellations. */}
    }
    if(!plans.length)return;
    const device = await pushDevice(false);
    if (!device) return;
    const now = Date.now();
    const work = plans.filter(p => p.pending || (p.due !== null && p.due <= now &&
      ['queued','sending'].includes(p.state))).sort((a,b) => Number(a.due !== null) - Number(b.due !== null));
    for (const plan of work) {
      if (!navigator.onLine) break;
      await sync(plan, device);
    }
  });
  queue = run.catch(() => {});
  return run;
}

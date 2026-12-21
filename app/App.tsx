import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, AppState, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { classifyTask, Task, TaskInput } from './src/domain';
import { initDatabase, listTasks, createTask, updateTask, toggleTask, deleteTask, reconcileReminders, getReminderWarnings } from './src/data';
import { getPermissionStatus, requestPermission, setupNotifications } from './src/notifications';
import { theme } from './src/theme';
import { formatHeaderDate, formatTaskDate as dateLabel, quickTaskBucket } from './src/presentation';

const c = theme.color;
type Segment = 'today' | 'later' | 'completed';
type Screen = { kind: 'detail'; id: string } | { kind: 'edit'; id: string | null } | { kind: 'settings' } | null;
const blank = (): TaskInput => ({ title: '', notes: '', bucket: 'today', dueAt: null, reminderAt: null });
const errorLabel = (error: unknown) => error instanceof Error ? error.message : String(error);
function Button({ title, onPress, secondary = false, danger = false, disabled = false }: { title: string; onPress: () => void; secondary?: boolean; danger?: boolean; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress} style={({ pressed }) => [s.button, secondary && s.secondary, danger && s.dangerButton, { opacity: disabled ? 0.45 : pressed ? 0.72 : 1 }]}><Text style={[s.buttonText, secondary && { color: c.accent }, danger && { color: c.danger }]}>{title}</Text></Pressable>;
}
function AppContent() {
  const [tasks, setTasks] = useState<Task[]>([]);
  // Refresh local-day classification while the app remains open across midnight.
  const [, setClock] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quick, setQuick] = useState('');
  const [segment, setSegment] = useState<Segment>('today');
  const [screen, setScreen] = useState<Screen>(null);
  const [draft, setDraft] = useState<TaskInput>(blank);
  const [formError, setFormError] = useState('');
  const [permission, setPermission] = useState<Notifications.NotificationPermissionsStatus | null>(null);
  const [picker, setPicker] = useState<{ field: 'dueAt' | 'reminderAt'; mode: 'date' | 'time'; value: Date } | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const reduceMotion = useRef(true);
  const fade = useRef(new Animated.Value(1)).current;
  const mounted = useRef(true);
  const operation = useRef(false);
  const selected = screen && 'id' in screen ? tasks.find(task => task.id === screen.id) : undefined;
  const refresh = useCallback(async (reconcile = true) => {
    let warning = '';
    if (reconcile) { try { await reconcileReminders(); } catch (e) { warning = `任务保留在本机，提醒校对失败：${errorLabel(e)}`; } }
    const items = await listTasks();
    const reminderIssues = getReminderWarnings();
    if (!warning && reminderIssues.length) warning = `任务操作已保存在本机，但提醒处理未完成：${reminderIssues.join(' ')}`;
    if (mounted.current) { setTasks(items); if (warning) setError(warning); }
    try { const status = await getPermissionStatus(); if (mounted.current) setPermission(status); } catch { /* Settings explicitly exposes unavailable permission status. */ }
    return items;
  }, []);
  const openNotification = useCallback(async (response: Notifications.NotificationResponse) => {
    try {
      const items = await refresh();
      const data = response.notification.request.content.data;
      const task = typeof data?.taskId === 'string' ? items.find(item => item.id === data.taskId) : undefined;
      if (task) { setScreen({ kind: 'detail', id: task.id }); setSegment(classifyTask(task)); }
      else { setScreen(null); setNotice('这条提醒对应的任务已不存在或来自旧版本，请在列表中查看。'); }
      // Do not reopen an already consumed notification on every later cold start.
      await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    } catch (e) { setError(`无法打开提醒：${errorLabel(e)}`); }
  }, [refresh]);
  useEffect(() => {
    mounted.current = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { reduceMotion.current = value; }).catch(() => {});
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { reduceMotion.current = value; });
    const start = async () => {
      try {
        await initDatabase();
        try { await setupNotifications(); } catch (e) { setNotice(`通知服务暂不可用，不影响本机记录：${errorLabel(e)}`); }
        await refresh();
        try { const response = await Notifications.getLastNotificationResponseAsync(); if (response) await openNotification(response); }
        catch (e) { setNotice(`无法读取上次提醒，仍可正常使用任务列表：${errorLabel(e)}`); }
      }
      catch (e) { setError(`启动未完成：${errorLabel(e)}。请重试，已有数据不会被清空。`); }
      finally { if (mounted.current) setLoading(false); }
    };
    void start();
    const active = AppState.addEventListener('change', state => { if (state === 'active') void refresh().catch(e => setError(`刷新失败：${errorLabel(e)}`)); });
    const response = Notifications.addNotificationResponseReceivedListener(value => { void openNotification(value); });
    return () => { mounted.current = false; motion.remove(); active.remove(); response.remove(); };
  }, [openNotification, refresh]);
  const run = async (action: () => Promise<void>) => {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError('');
    try { await action(); } catch (e) { setError(`操作未完成：${errorLabel(e)}。请检查列表后重试。`); }
    finally { operation.current = false; setBusy(false); }
  };
  const quickSave = () => {
    if (!quick.trim()) return;
    void run(async () => {
      const task = await createTask({ ...blank(), title: quick.trim(), bucket: quickTaskBucket(segment) });
      setQuick('');
      // Never leave a freshly saved task hidden in another list.
      setSegment(classifyTask(task));
      setUndoId(null);
      await refresh(false);
    });
  };
  const edit = (task?: Task) => { setDraft(task ? { title: task.title, notes: task.notes, bucket: task.bucket, dueAt: task.dueAt, reminderAt: task.reminderAt } : blank()); setFormError(''); setPicker(null); setScreen({ kind: 'edit', id: task?.id ?? null }); };
  const close = () => { if (operation.current) return; setPicker(null); if (screen?.kind === 'edit' && screen.id) setScreen({ kind: 'detail', id: screen.id }); else setScreen(null); };
  const ensurePermission = async () => {
    try {
      let result = await getPermissionStatus();
      if (!result.granted && result.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) result = await requestPermission();
      setPermission(result);
      if (!result.granted && result.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) setNotice('尚未获通知权限：任务仍可保存，但提醒不会安排。可在设置中授权。');
    } catch (e) { setNotice(`无法启用通知，任务仍可保存：${errorLabel(e)}`); }
  };
  const chooseDate = (field: 'dueAt' | 'reminderAt') => {
    const open = () => setPicker({ field, mode: 'date', value: new Date(draft[field] ?? Date.now() + 3600000) });
    if (field === 'reminderAt') Alert.alert('启用本机提醒', '通知将显示任务标题，可能出现在锁屏上。系统省电设置可能延迟提醒；拒绝授权不影响保存任务。', [{ text: '取消', style: 'cancel' }, { text: '继续选择', onPress: () => { void ensurePermission().then(open); } }]);
    else open();
  };
  const onDateChange = (event: DateTimePickerEvent, value?: Date) => {
    if (!picker) return;
    if (event.type === 'dismissed' || !value) { setPicker(null); return; }
    if (Platform.OS === 'android' && picker.mode === 'date') { const next = new Date(picker.value); next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate()); setPicker({ ...picker, mode: 'time', value: next }); return; }
    const next = new Date(picker.value);
    if (Platform.OS === 'android') next.setHours(value.getHours(), value.getMinutes(), 0, 0);
    else next.setTime(value.getTime());
    setDraft(current => ({ ...current, [picker.field]: next.getTime() }));
    if (Platform.OS === 'android') setPicker(null); else setPicker({ ...picker, value: next });
  };
  const saveDraft = () => {
    if (!draft.title.trim()) { setFormError('请填写任务标题。'); return; }
    if (draft.reminderAt !== null && draft.reminderAt <= Date.now() && draft.reminderAt !== selected?.reminderAt) { setFormError('新设置的提醒必须是未来时间；原有过去提醒可保持不变。'); return; }
    void run(async () => { const task = screen?.kind === 'edit' && screen.id ? await updateTask(screen.id, draft) : await createTask(draft); await refresh(false); setSegment(classifyTask(task)); setPicker(null); setScreen({ kind: 'detail', id: task.id }); if (!task.completedAt && task.reminderAt && task.reminderAt > Date.now() && !task.notificationId) setNotice('任务已保存，但提醒未安排。请检查通知权限，或在设置中重新校对。'); });
  };
  const toggle = (task: Task) => { void run(async () => { await toggleTask(task.id); if (!reduceMotion.current) { fade.setValue(0.65); Animated.timing(fade, { toValue: 1, duration: 180, useNativeDriver: true }).start(); } void Haptics.selectionAsync().catch(() => {}); setUndoId(task.completedAt === null ? task.id : null); await refresh(false); }); };
  const remove = (task: Task) => Alert.alert('删除这个任务？', '删除后无法恢复，已安排的提醒也会取消。', [{ text: '保留', style: 'cancel' }, { text: '删除任务', style: 'destructive', onPress: () => { void run(async () => { await deleteTask(task.id); setScreen(null); setUndoId(null); await refresh(false); }); } }]);
  const visible = tasks.filter(task => classifyTask(task) === segment);
  const allowed = permission?.granted || permission?.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
  return <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}><StatusBar style="dark" /><KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
    <View style={s.top}><Text style={s.eyebrow}>留一点空间 · 给重要的事</Text><Pressable accessibilityRole="button" accessibilityLabel="打开设置" style={s.settings} onPress={() => setScreen({ kind: 'settings' })}><Text style={s.link}>设置</Text></Pressable></View>
    <Text style={s.heading}>慢慢来，一件件完成。</Text><Text style={s.subtitle}>{formatHeaderDate()}</Text>
    {error ? <View accessibilityLiveRegion="polite" style={s.error}><Text style={s.errorText}>{error}</Text><Button title="重新加载" secondary onPress={() => { void run(async () => { await initDatabase(); await refresh(); }); }} disabled={busy} /></View> : null}
    {notice ? <View accessibilityLiveRegion="polite" style={s.message}><Text style={s.body}>{notice}</Text><Button title="知道了" secondary onPress={() => setNotice('')} /></View> : null}
    <View style={s.quick}><Text style={s.label}>记下此刻想到的事</Text><TextInput accessibilityLabel="快速输入任务标题" placeholder="接下来，想做什么？" placeholderTextColor={c.muted} value={quick} onChangeText={setQuick} onSubmitEditing={quickSave} returnKeyType="done" maxLength={200} style={s.quickInput} editable={!busy} /><View style={s.actions}><Button title={busy ? '保存中…' : '保存任务 ＋'} onPress={quickSave} disabled={busy || !quick.trim()} /><Button title="详细添加" secondary onPress={() => edit()} disabled={busy} /></View></View>
    <View style={s.tabs}>{(['today', 'later', 'completed'] as Segment[]).map((key, index) => <Pressable accessibilityRole="tab" accessibilityState={{ selected: segment === key }} key={key} onPress={() => setSegment(key)} style={[s.tab, segment === key && s.activeTab]}><Text style={[s.tabText, segment === key && { color: c.accent }]}>{['今天', '稍后', '已完成'][index]} {tasks.filter(task => classifyTask(task) === key).length}</Text></Pressable>)}</View>
    {loading ? <View style={s.empty}><ActivityIndicator color={c.accent} /><Text style={s.muted}>正在读取本机任务…</Text></View> : <Animated.View style={{ opacity: fade }}>{visible.length === 0 ? <View style={s.empty}><Text style={s.emptyMark}>○</Text><Text style={s.cardTitle}>{segment === 'completed' ? '完成的每一步，都算数' : segment === 'today' ? '今天，留一点从容' : '不着急，先放在这里'}</Text><Text style={s.muted}>{segment === 'completed' ? '勾选完成后，会在这里留下记录。' : '从上方记下一件小事就好。'}</Text></View> : visible.map(task => <View key={task.id} style={s.task}><Pressable disabled={busy} accessibilityRole="checkbox" accessibilityState={{ checked: task.completedAt !== null }} accessibilityLabel={`${task.completedAt ? '恢复未完成' : '完成任务'}：${task.title}`} style={s.checkTouch} onPress={() => toggle(task)}><View style={[s.check, task.completedAt !== null && s.checked]}><Text style={{ color: 'white', fontSize: 17 }}>{task.completedAt !== null ? '✓' : ''}</Text></View></Pressable><Pressable accessibilityRole="button" accessibilityLabel={`查看任务：${task.title}`} style={s.taskContent} onPress={() => setScreen({ kind: 'detail', id: task.id })}><Text style={[s.cardTitle, task.completedAt !== null && s.completed]}>{task.title}</Text>{task.dueAt !== null ? <Text style={[s.meta, !task.completedAt && task.dueAt < Date.now() && { color: c.danger }]}>{!task.completedAt && task.dueAt < Date.now() ? '已逾期 · ' : '截止 · '}{dateLabel(task.dueAt)}</Text> : null}{task.reminderAt !== null && !task.completedAt ? <Text style={s.meta}>{task.reminderAt <= Date.now() ? '提醒时间已过' : task.notificationId ? '提醒已安排' : '提醒未安排'}</Text> : null}</Pressable><Text accessibilityElementsHidden style={s.chevron}>›</Text></View>)}</Animated.View>}
    {undoId ? <View accessibilityLiveRegion="polite" style={s.undo}><Text style={s.body}>已完成，很好的一步。</Text><Button title="撤销完成" secondary disabled={busy} onPress={() => { const task = tasks.find(item => item.id === undoId); if (task?.completedAt !== null && task) toggle(task); setUndoId(null); }} /></View> : null}<Text style={s.footer}>只在本机，安心记录。无需账号 · 离线可用</Text>
  </ScrollView></KeyboardAvoidingView>
  <Modal visible={screen !== null} animationType="none" onRequestClose={close} presentationStyle="pageSheet"><SafeAreaView style={s.safe}><KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}><View style={s.modalTop}><Text style={s.modalHeading}>{screen?.kind === 'settings' ? '关于这片空间' : screen?.kind === 'edit' ? screen.id ? '编辑任务' : '新的一件事' : '任务详情'}</Text><Button title={screen?.kind === 'edit' ? '取消' : '关闭'} secondary onPress={close} disabled={busy} /></View>
    {screen?.kind === 'edit' ? <View style={s.section}><Text style={s.label}>标题 · 必填</Text><TextInput accessibilityLabel="任务标题，必填" style={s.input} value={draft.title} onChangeText={title => setDraft({ ...draft, title })} maxLength={200} multiline placeholder="一件具体的小事" /><Text style={s.label}>备注</Text><TextInput accessibilityLabel="任务备注" style={[s.input, s.notes]} value={draft.notes} onChangeText={notes => setDraft({ ...draft, notes })} maxLength={10000} multiline textAlignVertical="top" placeholder="补充细节，或者留句话给自己" /><Text style={s.label}>分组</Text><View style={s.actions}>{(['today', 'later'] as const).map(key => <Button key={key} title={`${draft.bucket === key ? '✓ ' : ''}${key === 'today' ? '今天' : '稍后'}`} secondary={draft.bucket !== key} onPress={() => setDraft({ ...draft, bucket: key })} />)}</View>{(['dueAt', 'reminderAt'] as const).map(field => <View style={s.dateCard} key={field}><Text style={s.label}>{field === 'dueAt' ? '截止时间 · 可选' : '提醒时间 · 可选'}</Text><Text style={s.body}>{dateLabel(draft[field])}</Text><View style={s.actions}><Button title={field === 'dueAt' ? '选择截止时间' : '选择提醒时间'} secondary onPress={() => chooseDate(field)} />{draft[field] !== null ? <Button title="清除" secondary onPress={() => { setPicker(null); setDraft({ ...draft, [field]: null }); }} /> : null}</View></View>)}{picker ? <View style={s.dateCard}><Text style={s.label}>{picker.field === 'dueAt' ? '选择截止时间' : '选择提醒时间'}</Text><DateTimePicker key={`${picker.field}-${picker.mode}`} value={picker.value} mode={Platform.OS === 'ios' ? 'datetime' : picker.mode} display={Platform.OS === 'ios' ? 'spinner' : 'default'} onChange={onDateChange} />{Platform.OS === 'ios' ? <Button title="确认时间" secondary onPress={() => { setDraft(current => ({ ...current, [picker.field]: picker.value.getTime() })); setPicker(null); }} /> : null}</View> : null}<Text style={s.muted}>按设备本地日期与时间选择，不会从标题猜测日期。截止时间与提醒相互独立。</Text>{formError ? <Text accessibilityLiveRegion="polite" style={s.errorText}>{formError}</Text> : null}<Button title={busy ? '正在保存…' : '保存更改'} onPress={saveDraft} disabled={busy} /></View> : screen?.kind === 'detail' ? selected ? <View style={s.section}><Text style={s.detailTitle}>{selected.title}</Text><Text style={s.pill}>{selected.completedAt !== null ? '✓ 已完成' : classifyTask(selected) === 'today' ? '今天 · 待完成' : '稍后 · 待完成'}</Text><Text style={s.label}>备注</Text><Text selectable style={s.body}>{selected.notes || '没有备注，简单也很好。'}</Text><Text style={s.label}>截止时间</Text><Text style={s.body}>{dateLabel(selected.dueAt)}</Text><Text style={s.label}>提醒时间</Text><Text style={s.body}>{dateLabel(selected.reminderAt)}</Text>{selected.reminderAt !== null ? <Text style={s.muted}>{selected.completedAt !== null ? '任务已完成，提醒已取消。' : selected.reminderAt <= Date.now() ? '提醒时间已过，不会自动补发。' : selected.notificationId ? '已安排本机提醒，实际送达受系统设置影响。' : '提醒未安排。请在设置中检查权限并重新校对。'}</Text> : null}<Button title={selected.completedAt !== null ? '恢复为未完成' : '标记完成'} onPress={() => toggle(selected)} disabled={busy} /><Button title="编辑任务" secondary onPress={() => edit(selected)} disabled={busy} /><Button title="删除任务" secondary danger onPress={() => remove(selected)} disabled={busy} /></View> : <Text style={s.body}>任务已不存在，请返回列表。</Text> : screen?.kind === 'settings' ? <View style={s.section}><View style={s.dateCard}><Text style={s.cardTitle}>通知与提醒</Text><Text style={s.body}>当前状态：{permission ? allowed ? '已允许' : permission.canAskAgain ? '尚未允许' : '已关闭，请前往系统设置' : '暂时无法读取'}</Text><Text style={s.muted}>仅用于你主动设置的任务提醒。通知内容包含任务标题，可能在锁屏展示；省电模式、强行停止应用可能导致延迟或无法送达，不承诺准时到达。</Text><Button title="允许任务提醒" onPress={() => { void ensurePermission().then(() => refresh()).catch(e => setError(errorLabel(e))); }} disabled={busy} /><Button title="打开系统设置" secondary onPress={() => { void Linking.openSettings().catch(e => setError(`无法打开系统设置：${errorLabel(e)}`)); }} /><Button title="重新校对提醒" secondary disabled={busy} onPress={() => { void run(async () => { await refresh(); setNotice('已重新检查本机任务与提醒，请在任务详情查看安排状态。'); }); }} /></View><View style={s.dateCard}><Text style={s.cardTitle}>数据只留在这台设备</Text><Text style={s.body}>任务保存在本机 SQLite 数据库，无需联网、账号或云同步。卸载应用或清除应用数据会丢失记录；请妥善保留重要信息。</Text></View><Text style={s.muted}>留白待办 · 0.1.0\n一件件完成，也给生活留白。</Text></View> : null}
    {busy ? <ActivityIndicator accessibilityLabel="正在处理" color={c.accent} /> : null}{error && screen ? <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text> : null}{notice && screen ? <Text accessibilityLiveRegion="polite" style={s.muted}>{notice}</Text> : null}
  </ScrollView></KeyboardAvoidingView></SafeAreaView></Modal></SafeAreaView>;
}
export default function App() { return <SafeAreaProvider><AppContent /></SafeAreaProvider>; }
const s = StyleSheet.create({
  flex: { flex: 1 }, safe: { flex: 1, backgroundColor: c.background }, page: { padding: 24, paddingBottom: 64, gap: 20 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, eyebrow: { flex: 1, color: c.accent, fontSize: 13, letterSpacing: 1 }, settings: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center' }, link: { fontSize: 15, color: c.accent },
  heading: { fontSize: 30, lineHeight: 43, fontWeight: '700', color: c.ink, letterSpacing: -0.6 }, subtitle: { fontSize: 15, color: c.muted, marginTop: -12 },
  quick: { padding: 20, borderRadius: 24, backgroundColor: c.surface, gap: 12, borderWidth: 1, borderColor: c.line }, label: { fontSize: 14, color: c.muted, fontWeight: '600' }, quickInput: { fontSize: 19, color: c.ink, minHeight: 56, paddingVertical: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, button: { minHeight: 48, paddingHorizontal: 18, paddingVertical: 14, backgroundColor: c.accent, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, secondary: { backgroundColor: c.accentSoft }, dangerButton: { backgroundColor: c.dangerSoft }, buttonText: { fontSize: 15, fontWeight: '600', color: 'white', textAlign: 'center' },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, tab: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 14, justifyContent: 'center' }, activeTab: { backgroundColor: c.accentSoft }, tabText: { fontSize: 15, fontWeight: '600', color: c.muted },
  task: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, borderRadius: 20, padding: 8, marginBottom: 12, gap: 2 }, checkTouch: { width: 48, minHeight: 56, justifyContent: 'center', alignItems: 'center', alignSelf: 'stretch' }, check: { width: 26, height: 26, borderWidth: 1.5, borderColor: c.controlBorder, borderRadius: 9, alignItems: 'center', justifyContent: 'center' }, checked: { backgroundColor: c.accent, borderColor: c.accent }, taskContent: { flex: 1, minHeight: 56, justifyContent: 'center', paddingVertical: 12, gap: 6 }, cardTitle: { fontSize: 17, lineHeight: 26, fontWeight: '600', color: c.ink }, completed: { textDecorationLine: 'line-through', color: c.muted }, meta: { fontSize: 13, lineHeight: 20, color: c.muted }, chevron: { fontSize: 25, color: '#8BA8A1', padding: 8 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 12, gap: 12 }, emptyMark: { color: c.accent, fontSize: 48, fontWeight: '200' }, muted: { fontSize: 14, lineHeight: 23, color: c.muted }, body: { fontSize: 16, lineHeight: 26, color: c.ink }, footer: { textAlign: 'center', fontSize: 12, lineHeight: 20, color: c.muted, marginTop: 12 }, error: { backgroundColor: c.dangerSoft, padding: 16, borderRadius: 16, gap: 12 }, errorText: { color: c.danger, fontSize: 15, lineHeight: 24 }, message: { backgroundColor: c.accentSoft, padding: 16, borderRadius: 16, gap: 12 }, undo: { backgroundColor: c.surface, padding: 16, borderRadius: 20, gap: 12 },
  modalTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, modalHeading: { fontSize: 24, fontWeight: '700', color: c.ink, flexShrink: 1 }, section: { gap: 20 }, input: { color: c.ink, fontSize: 17, lineHeight: 26, borderColor: c.line, borderWidth: 1, borderRadius: 14, padding: 16, minHeight: 56, backgroundColor: c.surface }, notes: { minHeight: 128 }, dateCard: { backgroundColor: c.surface, padding: 20, borderRadius: 20, gap: 14 }, detailTitle: { fontSize: 28, lineHeight: 40, fontWeight: '700', color: c.ink }, pill: { color: c.accent, fontSize: 15, fontWeight: '600' },
});

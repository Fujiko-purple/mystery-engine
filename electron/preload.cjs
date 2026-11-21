/**
 * 预加载脚本：只暴露一个极小的桥，给渲染层报告「是否正在生成」。
 * 关窗时主进程据此弹「正在生成，退出会中断」的确认，其余能力一概不给。
 * 必须用 CommonJS：沙箱化渲染进程的 preload 不支持 ESM。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  setBusy: (busy) => ipcRenderer.send('desktop:busy', busy === true),
})

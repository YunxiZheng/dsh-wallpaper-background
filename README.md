# DSH Wallpaper Engine Background

把本机 **Wallpaper Engine** 的壁纸接入 **DeepSeek Harness** 对话区域的插件。

视频壁纸直接播放；网页壁纸在沙盒 iframe 中实时运行；场景壁纸通过 Wallpaper Engine 官方窗口渲染后录制为 1080p 循环。支持按标签筛选，以及不透明度、填充、缩放、视差、模糊、亮度等显示选项。

> DSH plugin that uses your local Wallpaper Engine library as the conversation background: video wallpapers play, web wallpapers render live, and scene wallpapers are recorded once through Wallpaper Engine itself into a cached H.264 loop.

## 功能

- 启动时自动定位 Steam 库中的 Wallpaper Engine，扫描创意工坊壁纸与本地项目。
- 首次启用会镜像桌面当前正在使用的壁纸（可随时更换）。
- **视频壁纸**：直接播放，支持播放速度、音量、循环。
- **网页壁纸**：在沙盒 iframe 中实时运行，页面和资源由本机认证路由提供。
- **场景壁纸**：调用 Wallpaper Engine 的“窗口内播放”能力，录制一次高清循环（约 15 秒全屏占用），之后像视频一样播放。
- **标签筛选**：按 Anime、Game、Nature 等标签聚合，可多选组合。
- 可调：不透明度、填充方式、缩放、九宫格对齐、鼠标视差、模糊、亮度。
- 壁纸文件只在本机读取，不会上传。

## 安装

### 通过 DSH 插件市场（Discover）

在 DSH 中打开 **设置 → 插件 → Discover → 索引源**，添加：

```
https://raw.githubusercontent.com/YunxiZheng/dsh-wallpaper-background/main/docs/index.json
```

然后搜索 “Wallpaper Engine” 安装。如果仓库启用了 GitHub Pages，也可以使用：

```
https://yunxizheng.github.io/dsh-wallpaper-background/index.json
```

> 插件市场索引使用 Git 源，直接指向本仓库 `plugin/` 目录的一个固定 commit，不依赖 npm 发布。

### 通过 Release 安装

1. 从 [Releases](https://github.com/YunxiZheng/dsh-wallpaper-background/releases) 下载 `dsh-wallpaper-background-1.1.0.zip`。
2. 解压得到 `dsh-wallpaper-background` 文件夹，在 DSH 插件页选择“安装插件”并指向它；或在安装框填 `file:<解压目录>\dsh-wallpaper-background`。
3. 如果没有自动加载，重启一次 DSH。
4. 打开 **设置 → 壁纸引擎背景**。

### 从源码

```sh
git clone https://github.com/YunxiZheng/dsh-wallpaper-background.git
```

在 DSH 插件页安装仓库里的 `plugin` 目录。插件本身没有 npm 依赖，`plugin/` 可以直接作为本地组合包使用。

## 依赖

- Windows
- Steam 版 Wallpaper Engine（需要桌面版进程在托盘运行）
- DeepSeek Harness `>= 0.2.1-rc.5`
- 场景录制需要 **ffmpeg** 在 PATH 中，或通过 `FFMPEG_PATH` 指定：
  ```powershell
  winget install Gyan.FFmpeg
  ```

## 使用

打开 **设置 → 壁纸引擎背景**：

- **视频壁纸**：选中即播放。可调播放速度、音量。
- **网页壁纸**：选中即实时渲染。沙盒限制同源存储和部分声音能力。
- **场景壁纸**：先显示预览图，点击 **「录制动态画面」** 并确认。Wallpaper Engine 会全屏播放这张壁纸约 15 秒，ffmpeg 同时录制为 1920×1080 的 H.264 循环；结束后自动关闭窗口并播放缓存。
- **标签**：列表上方的标签条按出现次数排序，可多选组合筛选。

场景缓存位于 `~/.dsh/wallpaper-engine-cache/scenes/`，可手动删除以释放空间。

## 实现

| 部分 | 文件 | 作用 |
|---|---|---|
| Host | `plugin/scan.js` | 发现 Steam 库、解析 `project.json`、读取场景缓存 |
| Host | `plugin/index.js` | 认证的目录/媒体/网页静态/场景录制路由 |
| Host | `plugin/scene.js` | Wallpaper Engine `-playInWindow` + ffmpeg 录制循环 |
| Client | `plugin/client.js` | 背景图层（portal 到对话面板）、设置页、标签筛选 |
| 清单 | `plugin/cordis.patch.yml` | 插件行 `wallpaper-engine` |

- 媒体请求通过 DSH Connection 服务认证；浏览器只使用目录 id，不直接传文件路径。
- 网页壁纸路由 `/wallpaper-engine/web/<id>/...` 做了路径穿越防护。
- 场景录制窗口由 PowerShell 置顶/全屏，录制完成后用 `-control closeWallpaper` 关闭。
- 场景循环按源文件 mtime 失效，重新录制会生成新的缓存 URL。

## 仓库结构

```
plugin/     可安装的 DSH 组合包（package.json、Host、Client、locale、icon）
docs/       插件市场格式 1 索引与图标（GitHub Pages / raw）
release/    1.1.0 的 zip、tgz 与 SHA256SUMS
```

## 开发

`plugin/` 是纯 JavaScript，无构建步骤。修改后在 DSH 中重新安装/热重载即可：

- Host 文件：`index.js`、`scan.js`、`scene.js`
- Client 文件：`client.js`
- 语言包：`locale/en.json`、`locale/zh.json`

发版时同步更新：

1. `plugin/package.json` 的 `version`；
2. `release/` 里的 zip/tgz 与校验和；
3. `docs/index.json` 中指向新 commit 的 Git `source`（或新增一个 version 条目）；
4. GitHub Release 与 tag。

## 已知限制

- 场景壁纸是“录一次、循环播放”，不是实时场景：可能有循环接缝，录制结果为静音视频；录制期间屏幕会被全屏占用约 15 秒。
- 网页壁纸运行在沙盒 iframe 中，没有同源 Cookie/localStorage，部分依赖这些能力的网页壁纸会降级；声音受浏览器自动播放策略限制。
- 「应用」类壁纸仍使用预览图；「图片」类使用原图。
- 视频编码（如部分 HEVC/MKV）若 Chromium 不支持，会自动回退到预览图。
- 仅支持 Steam 版 Wallpaper Engine；非 Steam 安装不会自动发现。

## License

MIT

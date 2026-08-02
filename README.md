# Pixiv Crawler Desktop Edition

> 本仓库是 [CWHer/PixivCrawler](https://github.com/CWHer/PixivCrawler) 的桌面版衍生项目，
> 基于上游提交 `cd80acc` 继续开发。`desktop` 分支不会自动合并上游后续改动；
> 与上游同步时会按需审查并手工整合，以保护本项目的 Electron GUI 与本地工作流兼容性。

![](https://img.shields.io/badge/python-3.9.6-green) ![](https://img.shields.io/badge/latest%20update-2022%2F11%2F7-green)

一个使用`Python`实现的`Pixiv`爬虫

## Main Features

运行时输出参考下图（2x faster）

![](/assets/run.gif)

**支持功能**

- 每日/月/年的不同排行榜

- 个人收藏

- 特定画师的作品

- 特定关键词的作品（支持高级关键词搜索，例如`(Lucy OR 边缘行者) AND (5000users OR 10000users)`）

- 马赛克拼图（`image_mix`）

  ![](./assets/mixture.png)

**设计思路**

- Notations

  - `artwork_id`: "93172108"

  - `artwork_url`: https://www.pixiv.net/artworks/93172108

    每个`artwork`可能包含多张图片

  - `image_url`: "https://i.pximg.net/img-original/img/2021/10/02/18/47/29/93172108_p1.jpg"

- 采用流水线设计

  不同阶段分别收集`artwork url`, `image url`，并传入下一阶段使用

- 模块化程度高，耦合度低

  例如已有`image url`（e.g., 配合[Pxer](https://github.com/FoXZilla/Pxer)使用），则可以考虑直接传入`downloader`下载

```mermaid
graph LR;
	F[start]-->A;
	A<==run parallelly==>A;
	A[crawler]--send artwork_url-->B[collector];
	B<==run parallelly==>B;
	B--send image url-->D[downloader];
	D==run parallelly==>D;
	D-->E[end];
```



## 目录结构

- `./image_mix`：马赛克拼图

- `./pixiv_crawler`：`Pixiv`爬虫

- `./templates`

    `Pixiv`网站部分`json`, `html`的样例
    
    说明见`./pixiv_crawler/collector/selectors.py`
    
    


## 如何使用

:warning: <u>此处仅含爬虫的使用教程</u>，马赛克拼图使用教程见`./image_mix/README.md`

### 1. 安装Python及其依赖库

- `Python 3.11`（项目验证环境：Conda `pixiv_py311`）

  ```powershell
  conda activate pixiv_py311
  python -m pip install --upgrade -r requirements.txt
  ```

### 2. 修改配置文件

配置文件为`./pixiv_crawler/config.py`，含:warning:项必须修改

- `MODE_CONFIG`部分

  <u>该设置仅适用于抓取排行榜图片</u>

  - `START_DATE`: 排行榜开始日期 :warning:
  - `RANGE`: 日期范围 :warning:
  - `MODE`: 哪个类型的排行榜（参考文件中`RANKING_MODES`） :warning:
  - `CONTENT_MODE`: 下载插画、漫画或是全部类型的作品（参考文件中`CONTENT_MODES`） :warning:
  - `N_ARTWORK`: 排行榜前`k`幅作品 :warning:

- `OUTPUT_CONFIG`部分

  该设置用于控制输出信息程度，可用于调试

  - `VERBOSE`: 输出最多的信息（不建议开启）
  - `PRINT_ERROR`: 输出遇到异常的类型（可用于调试，偶尔`TimeOut`属于正常情况）

- `NETWORK_CONFIG`部分

  - `PROXY`: 代理设置（`Clash`无需修改，`SSR`需要修改端口号） :warning:
  - `HEADER`: 基础请求头，目前仅含浏览器头

- `USER_CONFIG`部分

  - `USER_ID`: 修改成自己的`uid`，参考个人资料页面的网址`https://www.pixiv.net/users/{UID}` :warning:

  - `COOKIE`: 通过仓库根目录的 `.env` 文件提供，不要写入 `config.py` 或提交到 Git :warning::warning::warning:

    1. 打开浏览器的`DevTools`（一般为F12），切换到`Network`栏

    2. 访问排行榜并刷新页面，在`DevTools`中找到`ranking.php`

       ![](./assets/cookie.png)

       将 `cookie:` 后面所有的字符（最大的红框所示）复制到本地 `.env`：

       ```dotenv
       PIXIV_COOKIE=你的 Pixiv Cookie
       ```

       可先复制 `.env.example`；`.env` 已被 Git 忽略。Electron GUI 仍通过
       Windows `safeStorage` 注入 Cookie，不依赖该文件。

- `DOWNLOAD_CONFIG`部分

  - `STORE_PATH`: 图片保存位置
  - `N_TIMES`: 下载失败后的重复请求次数
  - `WITH_TAG`: 是否需要抓取标签；开启后写入中央 TAG 元数据库并同步兼容的`tags.json`
  - `FAIL_DELAY`: 下载失败后延时（秒）
  - `N_THREAD`: 并行下载的线程数量（根据CPU核数调整） :warning:
  - `THREAD_DELAY`: 每个线程启动的延时（秒）

### 3. 修改主程序

参考`./pixiv_crawler/main.py`中注释代码

`capacity`参数用于限制下载流量

- 下载排行榜作品

  正确配置`MODE_CONFIG`，修改主程序

  ```python
  app = RankingCrawler(capacity=200)
  app.run()
  ```

- 下载个人公开收藏作品

  正确配置`USER_CONFIG`，修改主程序

  `n_images`参数用于限制最大下载数量

  ```python
  app = BookmarkCrawler(n_images=20, capacity=200)
  app.run()
  ```

- 下载某位画师的作品

  `artist_id`参数为画师的`uid`

  ```python
  app = UserCrawler(artist_id="32548944", capacity=200)
  app.run()
  ```

- 下载某个关键词的作品

  **注**：按照热门度排序需要`premium`账户

  正确配置`USER_CONFIG`，修改主程序

  `keyword`参数为关键词

  `n_images`参数用于限制最大下载数量

  ```python
  app = KeywordCrawler(keyword="(Lucy OR 边缘行者) AND (5000users OR 10000users)",
                       order=False, mode=["safe", "r18", "all"][-1], n_images=20, capacity=200)
  app.run()
  ```

### 4. 运行

`python main.py`

### 5. 按TAG筛选图片

下载完成后，可以用中央 TAG 元数据库或兼容的`tags.json`快速移动某个TAG对应的图片：

```bash
python pixiv_crawler/cli.py filter-tag 猫 --source-dir images --output-dir selected/cat
```

GUI 默认使用应用设置中的中央 SQLite 元数据库，并按文件名中的作品 ID 关联 TAG；
因此图片移动到其他目录后不需要重新抓取。CLI 仍兼容`<source-dir>/tags.json`，
需要模糊匹配时加`--partial`，只预览不移动时加`--dry-run`。

### 6. 为本地图片补充TAG索引

如果图片已经在本地，但缺少`tags.json`，可以根据文件名批量补充TAG索引。
文件名需要符合Pixiv下载格式，例如`144431180_p0.png`、`144431180_p1.jpg`。

```powershell
$env:PIXIV_COOKIE = "你的 Pixiv Cookie"
python pixiv_crawler/cli.py collect-tags --source-dir images --user-id 你的Pixiv用户UID
```

默认将 TAG 保存到中央 SQLite 元数据库，并同步维护`<source-dir>/tags.json`作为兼容备份。
Windows CLI 默认数据库位于`%LOCALAPPDATA%\PixivCrawler\pixiv-metadata.sqlite3`；
GUI 可在“应用设置”中修改数据库路径。如需显式指定：

```powershell
python pixiv_crawler/cli.py collect-tags --source-dir images --tags-json images/tags.json --metadata-db D:\PixivData\pixiv-metadata.sqlite3 --user-id 你的Pixiv用户UID --proxy 127.0.0.1:1080
```

首次使用某个旧目录时，会自动把目录内`tags.json`合并导入中央库；同一作品在其他目录
再次出现时会直接复用中央库，不重复访问 Pixiv。数据库合并使用事务，兼容 JSON 使用
原子写入，已有 TAG 只合并、不静默删除。
为降低大量补全时的请求突发，补TAG默认最多使用2个线程，全局每1.5秒启动一个请求；
每100个作品保存一次检查点并暂停30秒。遇到临时错误会指数退避，连续收到3次`429`
或遇到`401/403`时会停止任务。再次运行即可从中央数据库中的检查点继续补全。

### 7. Electron Windows GUI（开发版）

仓库内提供了一个简单的 Electron GUI，支持：

- 下载当前账号的公开收藏
- 下载指定画师的作品
- 按 TAG 精确或模糊筛选已下载图片
- 查找并预览相似图片，不会自动移动或删除文件
- 最多同时运行 3 个普通爬虫任务；TAG补全会独占网络任务槽位，其余任务自动排队
- 独立查看、停止或移除每个任务

GUI 需要本机已安装 Node.js、Conda `pixiv_py311` 环境和本项目的 Python 依赖。首次运行：

```powershell
npm install
npm start
```

启动时会优先自动查找 Conda `pixiv_py311` 的解释器，并把旧的 `python`/`py`
默认设置迁移为该环境的绝对路径；找不到环境时才回退到系统 PATH 中的 `python`。
设置页仍可填写其他 Python 可执行文件路径进行手工覆盖。

首次使用时，在“应用设置”中填写 Pixiv 用户 UID、Cookie、代理、图片保存目录和
TAG 元数据库路径。Cookie 使用 Electron `safeStorage` 调用 Windows 系统加密后保存，
不会写回 `pixiv_crawler/config.py`。

应用仅保存设置。任务记录与日志只保留在本次运行中，关闭应用时会终止仍在运行的 Python 子进程。

相似图片首次扫描会在所选目录生成`.pixivcrawler-image-fingerprints.sqlite3`指纹缓存。后续扫描会复用大小、修改时间和算法版本均未变化的图片记录，只重新读取新增或已修改图片；删除该缓存文件即可强制重建全部指纹。
大目录扫描会限制进度刷新频率，并分批展示相似图片结果，避免缓存全命中时大量消息和缩略图同时阻塞界面。
重新选择目录时，GUI 默认从当前目录的父目录打开系统选择器，避免 Windows 在弹窗显示前再次枚举大型图片目录。

### 8. 注意事项 :warning:

- `COOKIE`过期时间较长，一般几天内可重复使用

## 开源许可与原项目归属

本项目基于原作者 CWHer 的 [PixivCrawler](https://github.com/CWHer/PixivCrawler) 修改，
依照 [GNU General Public License v3.0](./LICENSE) 发布。原项目及其贡献者的著作权归各自权利人所有。

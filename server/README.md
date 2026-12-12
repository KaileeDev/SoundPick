# 音心乐同步服务

使用 Node.js 原生模块运行的私人音乐库同步服务，无第三方运行依赖。建议 Node.js 24 LTS 或更新版本。

服务保存歌单、歌曲元数据和收藏状态。音频文件不会上传；设备本地文件的实际内容不会被同步到其他设备。一个服务实例对应一个私人音乐库，所有连接该实例的设备使用同一访问密钥。该服务采用音心乐协议，**不兼容 LX Music 原有同步协议**。

## 本机启动

在项目根目录执行：

```sh
cp server/.env.example server/.env
openssl rand -hex 32
```

将生成的随机字符串填入 `server/.env` 的 `SYNC_ACCESS_KEY`，不要将密钥提交到仓库。然后启动：

```sh
node --env-file=server/.env server/index.mjs
```

在 App 的同步设置中填写：

- 本机浏览器或 iOS 模拟器：`http://localhost:8787`。
- Android 模拟器：`http://10.0.2.2:8787`。
- 同一 Wi-Fi 下的真机：电脑的局域网地址，例如 `http://192.168.1.10:8787`，访问密钥与服务端一致。电脑防火墙需允许 8787 端口。
- 公网设备：填写部署后的 `https://sync.example.com`。

原生 App 能否连接局域网 HTTP 还取决于开发构建中的 Android 网络安全设置与 iOS ATS/本地网络权限；发布构建建议直接使用 HTTPS。HTTPS 网页不能访问 HTTP 同步地址，这是浏览器的混合内容限制。

## 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SYNC_ACCESS_KEY` | 无 | 必填，16–1024 字符，推荐使用 64 字符随机密钥；前后不得含空白 |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址，局域网可访问 |
| `SYNC_DATA_DIR` | `server/data` | 保存 `library.json` 的目录；环境变量中的相对路径相对启动目录 |
| `SYNC_ALLOWED_ORIGINS` | 本机开发来源 | 浏览器来源允许列表，用逗号分隔，如 `http://localhost:8081,https://music.example.com` |

未配置允许列表时，仅允许 `http` / `https` 的 `localhost`、`127.0.0.1`、`[::1]` 浏览器来源，端口不限。配置后会替换默认列表，按完整 origin 精确匹配；空值表示不允许任何浏览器来源。原生请求不携带 Origin，仍可使用有效密钥连接。CORS 不是身份认证，所有同步请求都必须携带密钥。

## Docker 与公网部署

```sh
docker build -f server/Dockerfile -t yinxinyue-sync .
docker run -d --name yinxinyue-sync --restart unless-stopped \
  --env-file server/.env \
  -e SYNC_DATA_DIR=/data \
  -p 127.0.0.1:8787:8787 \
  -v yinxinyue-sync-data:/data \
  yinxinyue-sync
```

示例只将端口绑定到宿主机回环地址，供 Caddy / Nginx 等反向代理访问。对公网提供服务时，使用 HTTPS 加密访问密钥及歌单内容。Caddy 配置示例：

```caddyfile
sync.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

如只在受信任的局域网测试，可把 Docker 的端口映射改成 `8787:8787`。生产部署建议在反向代理设置速率限制并备份数据卷。密钥丢失时在服务端更换并重启，再更新各设备配置；服务器不会提供密钥查询接口。

## 升级与恢复

0.3.0 使用协议 v2，需要同步更新服务器和所有客户端。旧 `/v1/sync` 返回 `426 UPGRADE_REQUIRED`，不会接收旧客户端的整单覆盖写入。

服务器第一次读取协议 v1 的 `library.json` 时，先将原始内容保存为 `library-v1-backup.json`，再迁移逐曲目状态并原子写入 v2。备份已存在时不会覆盖。备份或迁移失败会停止启动并保留原文件。客户端同样先保存升级前原始库，设置里提供“导出升级前备份”。

升级后容器的 `version` 为 2，旧版 App 无法读取新库；回退前请使用升级前备份。所有参与同步的设备应先完成升级。

## 协议 v2

`GET /health` 无需鉴权：

```json
{ "ok": true, "protocol": 2 }
```

`POST /v2/sync` 需要 `Authorization: Bearer <SYNC_ACCESS_KEY>` 以及 `Content-Type: application/json`。请求字段必须为 `deviceId` 和 `records`：

```json
{
  "deviceId": "iphone-unique-id",
  "records": [
    {
      "id": "playlist:my-favorites",
      "kind": "playlist",
      "updatedAt": 1793318400000,
      "deleted": false,
      "data": {
        "id": "my-favorites",
        "name": "通勤歌单",
        "description": "出门时听的声音",
        "cover": "coast",
        "trackIds": ["demo-coast"],
        "sync": {
          "version": 2,
          "fields": {
            "name": { "value": "通勤歌单", "at": 1793318400000, "actor": "iphone-unique-id" },
            "description": { "value": "出门时听的声音", "at": 1793318400000, "actor": "iphone-unique-id" },
            "cover": { "value": "coast", "at": 1793318400000, "actor": "iphone-unique-id" }
          },
          "entries": [{
            "id": "demo-coast", "present": true,
            "at": 1793318400000, "actor": "iphone-unique-id",
            "position": 0, "positionAt": 1793318400000, "positionActor": "iphone-unique-id"
          }]
        }
      }
    }
  ]
}
```

`records` 可以为空，用来拉取服务端完整状态。请求中的记录可为本机全部记录，也可仅为变化的记录。响应返回合并后的完整记录列表：

```json
{
  "protocol": 2,
  "syncedAt": 1793318401000,
  "records": []
}
```

错误响应为 `{ "error": "CODE", "message": "..." }`。主要状态码：`426` 客户端需要升级、`400` 无效字段或时间、`401` 密钥错误、`403` 浏览器来源未允许、`413` 数据过大、`415` 非 JSON 请求、`500` 无法持久化。网络失败或 500 响应时客户端应保留本地状态并提供重试。

### 合并与删除

- 记录种类：`playlist`、`track`、`favorite`、`playback`。同一 id 不允许修改种类。
- 歌单的 `data.sync` 必须包含 `version: 2`、三个元数据字段（name/description/cover）的独立时钟，以及各曲目的加入/移除状态、排序位置和时钟。`data.trackIds` 是由此计算出的展示顺序，服务器验证二者一致。该状态由客户端模型生成，调用方不应只修改 `trackIds`。
- 不同设备向同一歌单加入不同歌曲时会保留双方添加；移除某首歌不影响另一设备添加的其他歌曲。名称、简介、封面分别合并，整理曲目不会覆盖另一设备的改名。
- 每首歌的成员状态采用最新时钟；同毫秒的移除胜过加入，显式的后续重新加入会恢复该曲目。排序位置独立合并；同时修改同一首歌顺序时按时间和设备标识确定结果。同一位置按歌曲 id 稳定排列。
- 整份歌单删除采用 tombstone，胜过任何离线旧编辑，不会被旧设备复活。要恢复内容应创建新的歌单 id。
- 其他记录采用较新 `updatedAt`；相同时间先选删除，再按规范 JSON 排序选择，保证请求顺序不影响结果。
- 设备时间最多可比服务端快 5 分钟；超出会拒绝整个请求。客户端时钟使用 `max(Date.now(), 原记录.updatedAt + 1)`。
- 客户端和服务器共用 `mobile/src/lib/playlist-sync.ts`；Node.js 24+ 直接执行该无依赖 TypeScript 模块，Docker 构建从项目根目录复制该文件。

### 配对与播放接续

- 在已连接的 App 中主动生成配对码，另一设备粘贴后连接。配对码包含服务地址和访问密钥，不会放入 URL 查询参数、歌单或普通日志。App 拒绝超过 10 分钟的配对码；它只是配置传输格式，不是服务器可撤销的一次性令牌，密钥泄露后仍需在服务器更换。
- 分享播放进度默认关闭。开启后，客户端节流发布该设备的 `playback:<deviceId>` 记录；服务只接受请求设备自己的记录。其他设备只显示“继续播放”按钮，不会自动跳歌。关闭分享会同步删除自己的播放记录。
- 接续传输曲目 id、位置及可选队列/播放模式，不传音频文件，也不把临时音源 URL 写入记录。
- 同步回执保存最后成功时间及每条记录的摘要。未确认的本地修改显示“等待同步”；失败信息重启后保留。服务器成功响应且本地合并写入成功后才标为已同步。

### 限制和存储

- `id` / `deviceId` 为 1–128 字符，只接受英文字母、数字、点、下划线、冒号和连字符，首字符为字母或数字。
- 每次请求最多 2 MiB、最多 10,000 条记录。歌单记录最多 1 MiB，其他记录最多 32 KiB；data 最多嵌套 10 层；禁止原型字段。
- 整个音乐库最多 10,000 条记录（含删除记录）、16 MiB。大型客户端应分批上传变更，避免把超过 2 MiB 的完整音乐库放入单次请求。
- 数据写入临时文件、fsync 后原子重命名，成功后才返回同步结果。并发请求按事务串行合并，避免覆盖其他设备的更新。
- 仅支持单进程服务。不要让多个进程共用一个数据目录。
- 数据损坏时服务会拒绝启动并保留原文件，不会自动清空音乐库。可从已验证的备份恢复 `library.json`。

## 测试

```sh
node --test server/server.test.mjs
```

测试使用临时目录与随机本机端口，覆盖多端合并、并发写入、删除、重启恢复、鉴权、CORS、输入验证和大小限制。

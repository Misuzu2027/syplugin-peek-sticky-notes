# 开发与发布

## 本地开发

使用 Node.js 24 或更新版本以及 `package.json` 中锁定的 pnpm 版本。先运行 `pnpm install --frozen-lockfile`，然后将开发产物链接到思源工作空间。

```powershell
pnpm make-link
pnpm dev
```

`make-link` 可自动发现思源工作空间，也支持 `pnpm make-link -- --workspace "D:/SiYuanWorkspaces/Test"`。路径可指向工作空间根目录、`data/` 或 `data/plugins/`。脚本会将成功使用的路径保存到本机的 `scripts/link-config.json`。也可以根据 `scripts/link-config.example.json` 填写，或设置 `SIYUAN_PLUGIN_DIR`。非默认内核端口可通过 `SIYUAN_PORT` 指定。

链接位于 `<工作空间>/data/plugins/syplugin-peek-sticky-notes`，指向项目的 `dev/`。首次构建后在思源中启用或重载插件。`pnpm dev` 会在代码变化时重新编译，开发包包含内联 source map。已有普通安装目录或指向其他位置的链接时，脚本会保留原目标并报错。Windows 可通过开发者模式启用符号链接权限。

如果使用复制安装，每次先重新构建，再显式选择工作空间。工作空间须已有 `data/`，安装脚本拒绝覆盖开发链接。

```powershell
pnpm build
pnpm install-workspace -- --workspace "D:/SiYuanWorkspaces/Test"
```

按改动范围选用 `pnpm check`、`pnpm test` 或定向测试。`pnpm test:link` 和 `pnpm test:install` 使用隔离的临时目录。本机设计稿、演示和验收脚本放在 `local/`，需要保留在脚本目录中的个人脚本放在 `scripts/local/`。

## GitHub Release 与集市

1. 确认 `plugin.json` 和 `package.json` 版本一致，将所需文件提交到 `main`。在 GitHub 仓库启用 Actions，首次发布时，推送分支和指向首发提交的 `v0.1.0` 标签。

   ```sh
   git push -u origin main
   git tag -a v0.1.0 -m "Release v0.1.0"
   git push origin v0.1.0
   ```

2. 在 GitHub 的 **Actions** 页查看 **Publish plugin release** 的运行结果。工作流核对标签和版本，从标签对应的源码构建，在 **Releases** 页发布 Latest 正式版本并附上 `package.zip`。下载插件时使用这个附件。
3. 首次上架时，向 `siyuan-note/bazaar` 的 `main` 提交 PR，只在 `plugins.txt` 增加一行 `Misuzu2027/syplugin-peek-sticky-notes`。后续发布时同步提升两份清单的版本，再提交并推送对应的版本标签，由集市自动索引。

`package.zip` 应直接包含 `plugin.json`、`index.js`、`index.css`、中英文说明和清单声明的图片。文件名大小写必须一致。若集市 PR 检查失败，在原 PR 的检查评论里看原因，修复原仓库或 Release 后等待复查。若已上架的插件没有更新，检查 Latest Release、附件名、包内清单版本以及集市的 `stage-fail` Issue。

[集市提交及更新规范](https://github.com/siyuan-note/bazaar/blob/main/README.zh-CN.md) · [思源插件清单与打包规范](https://github.com/siyuan-note/plugin-sample/blob/main/README.zh-CN.md) · [集市问题列表](https://github.com/siyuan-note/bazaar/issues)

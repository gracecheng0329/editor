---
name: ship-pr
description: 功能確認完成後，建立分支、commit 並開 PR
disable-model-invocation: true
---

1. 執行 lint、type check、test，任一失敗就停止並回報。保留輸出，PR 的驗證證據會用到。
2. 看 git status 和 diff，列出要提交的檔案。有無關的變更或機密資料就先問我。
3. 如果在 main，建立新分支 `feat/<簡短描述>` 或 `fix/<簡短描述>`。
4. 只 add 這次功能的檔案，不用 `git add -A`。
5. commit 訊息沿用這個專案現有的格式。
6. 寫 PR body 前，用 Skill 工具載入 `mattpocock-skills:pr`（`/pr`），照它的範本撰寫，並在 Summary 用一兩句說明為什麼要改。沒有實際跑過的驗證不要寫進 Evidence。如果找不到這個 skill，PR body 改寫：改了什麼、為什麼、如何驗證。
7. push 後用 `gh pr create` 開 PR。
8. 回報 PR 連結。不要自行 merge。

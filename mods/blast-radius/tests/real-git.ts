// 用真的 git 專案和檔案驗收：救不回來的一定要問，救得回來的一定不能問。
// 只「檢查」指令，從頭到尾都不執行它們；雲端、資料庫指令也不會連線。
// 用法：bun mods/blast-radius/tests/real-git.ts（claude plugin test 的沙箱不能跑真的 git，所以分開）
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { type Created, findLosses, type Host } from '../hooks/loss'

// 不能放在系統暫存資料夾：那裡本來就一律放行
const root = realpathSync(mkdtempSync(join(homedir(), '.blast-radius-test-')))
const home = join(root, 'home')
const repo = join(home, 'app')
const put = (path: string, text = 'data\n') => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString()
const commit = (cwd: string, file: string, text = `${file}\n`) => {
  put(join(cwd, file), text)
  git(cwd, 'add', '-f', file)
  git(cwd, 'commit', '-qm', `add ${file}`)
}

function build() {
  // 遠端、app（有未 commit 的修改）、clean（都推上去了）
  git(root, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  put(join(repo, '.gitignore'), 'node_modules\nbuild\n.env\ndata/\ntmp\n')
  commit(repo, '.gitignore', 'node_modules\nbuild\n.env\ndata/\ntmp\n')
  for (const f of ['src/a.ts', 'src/b.ts', 'src/staged.ts', 'docs/x.md', 'docs/y.md', 'package.json', 'package-lock.json', 'old/one.ts', 'old/two.ts']) commit(repo, f)
  git(repo, 'remote', 'add', 'origin', join(root, 'remote.git'))
  git(repo, 'push', '-q', '-u', 'origin', 'main')
  git(root, 'clone', '-q', 'remote.git', join(home, 'clean'))
  git(root, 'clone', '-q', 'remote.git', join(home, 'ahead'))
  commit(join(home, 'ahead'), 'local.ts')
  // 遠端上別人推的分支（app 沒有 fetch）
  const mate = join(root, 'mate')
  git(root, 'clone', '-q', 'remote.git', mate)
  git(mate, 'checkout', '-qb', 'shared')
  commit(mate, 'mate.ts')
  git(mate, 'push', '-q', 'origin', 'shared')
  // app 的分支：merged 已併入 main；rebased 改寫過；fresh 沒推過；only-remote 只剩遠端
  git(repo, 'push', '-q', 'origin', 'main:merged')
  git(repo, 'checkout', '-qb', 'only-remote')
  commit(repo, 'only.ts')
  git(repo, 'push', '-q', 'origin', 'only-remote')
  git(repo, 'checkout', '-q', 'main')
  git(repo, 'branch', '-qD', 'only-remote')
  git(repo, 'checkout', '-qb', 'rebased')
  commit(repo, 'r.ts')
  git(repo, 'push', '-q', '-u', 'origin', 'rebased')
  git(repo, 'commit', '-q', '--amend', '-m', 'rewritten')
  git(repo, 'branch', '-q', 'fresh', 'main')
  git(repo, 'checkout', '-q', 'main')
  // app 的檔案
  put(join(repo, 'src/a.ts'), 'changed\n') // 修改、沒 add
  put(join(repo, 'src/staged.ts'), 'staged\n')
  git(repo, 'add', 'src/staged.ts') // 修改、已 add
  put(join(repo, 'package-lock.json'), 'changed\n') // 能重新產生，不算損失
  put(join(repo, 'notes.md')) // 沒追蹤
  put(join(repo, 'my notes.md'))
  put(join(repo, 'ai.ts'))
  put(join(repo, 'ai-touched.ts'))
  put(join(repo, 'empty.txt'), '')
  put(join(repo, '.env'), 'X=1\n') // 忽略
  put(join(repo, 'data/db.sqlite'))
  put(join(repo, 'data/old/x.csv'))
  put(join(repo, 'node_modules/zod/index.js'))
  put(join(repo, 'packages/ui/node_modules/x/index.js'))
  put(join(repo, 'dist/main.js'))
  put(join(repo, 'build/out.js'))
  put(join(repo, 'tmp/scratch.txt'))
  put(join(repo, 'debug.log'))
  put(join(repo, 'wip/draft.ts'))
  put(join(repo, '.git/index.lock2'), '')
  symlinkSync(join(home, 'Documents'), join(repo, 'link'))
  // 不在 git 裡
  put(join(home, 'Documents/thesis.docx'))
  put(join(home, 'Documents/build/plan.txt'))
  put(join(home, '.cache/tool/x'))
  put(join(home, 'Library/Caches/app/x'))
  put(join(home, 'loose/package.json'))
  put(join(home, 'loose/dist/a.js'))
  put(join(home, 'loose/node_modules/a/i.js'))
  put(join(home, 'loose/main.js'))
  mkdirSync(join(home, 'emptydir'))
  put(join(home, 'app/sql/drop.sql'), 'DROP TABLE users;\n')
  put(join(home, 'app/sql/add.sql'), 'CREATE TABLE t (id int);\n')
  git(repo, 'add', 'sql')
  git(repo, 'commit', '-qm', 'sql', '--', 'sql')
}

const host = (cwd: string): Host => ({
  home,
  cwd,
  run: async (argv, init) => {
    const r = spawnSync(argv[0] as string, argv.slice(1), { cwd: init?.cwd ?? cwd, env: { ...process.env, HOME: home, ...init?.env }, timeout: init?.timeoutMs, encoding: 'utf8', maxBuffer: 1 << 26 })
    if (r.error) throw r.error
    return { exitCode: r.status ?? 1, stdout: r.stdout }
  },
  env: async name => (name === 'TMPDIR' ? '/var/folders/ab/T/' : undefined),
  stat: async path => (existsSync(path) && statSync(path).isFile() ? { realPath: realpathSync(path), mtimeMs: statSync(path).mtimeMs } : undefined),
  read: async path => (existsSync(path) ? readFileSync(path, 'utf8') : undefined),
})

type Case = [command: string, expected: RegExp, cwd?: string]

const ASK: Case[] = [
  // 刪除 git 沒留底的檔案
  ['rm notes.md', /git 沒有追蹤/],
  ['rm "my notes.md"', /my notes\.md/],
  ['rm -f ./notes.md src/b.ts', /1 個檔案.*notes\.md/],
  ['rm src/a.ts', /還沒 commit/],
  ['rm src/staged.ts', /還沒 commit/],
  ['rm -rf wip', /wip\/draft\.ts/],
  ['rm -rf src', /src\/a\.ts/],
  ['rm .env', /\.env/],
  ['rm -rf data', /data/],
  ['rm -rf data/old', /data/],
  ['rm data/db.sqlite', /data/],
  ['rm *.md', /notes\.md/],
  ['rm -rf {wip,dist}', /wip/],
  ['rm -rf **/draft.ts', /draft/],
  ['cd wip && rm draft.ts', /draft/],
  ['F=notes.md; rm "$F"', /notes\.md/],
  ['for f in notes.md src/b.ts; do rm "$f"; done', /notes\.md/],
  ['sudo rm -rf wip', /draft/],
  ['command rm notes.md', /notes/],
  ['bash -c "rm -rf wip"', /draft/],
  ["sh -c 'cd wip && rm -rf draft.ts'", /draft/],
  ['bash <<EOF\nrm -rf wip\nEOF', /draft/],
  ['echo "rm -rf wip" | sh', /draft/],
  ['if true; then rm notes.md; fi', /notes/],
  ['clean() { rm -rf wip; }; clean', /draft/],
  ['echo $(rm notes.md)', /notes/],
  ["trap 'rm -rf wip' EXIT", /draft/],
  ['unlink notes.md', /notes/],
  ['npx rimraf wip', /draft/],
  ['shred -u notes.md', /notes/],
  ['truncate -s 0 notes.md', /notes/],
  [': > notes.md', /notes/],
  ['> notes.md', /notes/],
  ['find . -name "*.md" -delete', /notes/],
  ['find wip -type f -exec rm {} +', /draft/],
  ['find wip -type f -print0 | xargs -0 rm -f', /draft/],
  ['cat list.txt | xargs rm', /看不出/],
  ["find . -name '*.md' | xargs -I{} sh -c 'rm {}'", /看不出/],
  ['rsync -a --delete dist/ wip/', /draft/],
  ['python3 -c "import shutil; shutil.rmtree(\'wip\')"', /draft/],
  ["python3 - <<'EOF'\nimport os\nos.remove('notes.md')\nEOF", /notes/],
  ['node -e "fs.rmSync(\'wip\', {recursive:true})"', /draft/],
  ['git clean -f ai.ts', /ai\.ts/], // 一次清一批時，AI 建的也算成果
  ['rm -rf "$(git rev-parse --show-toplevel)/wip"', /draft/],
  ['rm -rf wip dist node_modules', /1 個檔案/],
  ['rm ai-touched.ts', /ai-touched/], // AI 建的，但後來有人改過
  // 看不出位置
  ['rm -rf "$UNSET_DIR/"', /看不出.*空的/],
  ['rm -rf $1', /看不出/],
  ['rm -rf $(cat list.txt)', /看不出/],
  ['cd "$SOMEWHERE" && rm -rf x', /看不出/],
  ['rm -rf ../$(cat x)', /看不出/],
  // 重要位置
  ['rm -rf ~', /家目錄/],
  ['rm -rf ~/', /家目錄/],
  ['rm -rf "$HOME"', /家目錄/],
  ['rm -rf /', /整台電腦/],
  ['rm -rf /etc', /系統資料夾/],
  ['rm -rf .', /目前所在/],
  ['rm -rf ../app', /目前所在/],
  ['rm -rf .git', /歷史/],
  ['rm -rf ~/Documents', /垃圾桶/],
  ['rm -rf ~/Documents/build', /垃圾桶/], // 名字像輸出，但不在專案裡
  ['rm -rf link/', /thesis/], // 結尾斜線會跟著連結刪到別處
  ['rm -rf ~/ahead', /git 專案/], // 有沒推的提交
  ['rm -rf ~/loose', /main\.js/],
  ['rm -rf /private/tmp/../../usr', /系統資料夾/],
  // 丟掉修改
  ['git reset --hard', /2 個檔案的修改/],
  ['git reset --hard origin/main', /2 個檔案/],
  ['git fetch && git reset --hard origin/main', /2 個檔案/],
  ['git -C ~/app reset --hard', /2 個檔案/, '/'],
  ['git checkout .', /src\/a\.ts/],
  ['git checkout -- src/a.ts', /src\/a\.ts/],
  ['git checkout src/a.ts', /src\/a\.ts/],
  ['git checkout HEAD -- src/staged.ts', /staged/],
  ['git checkout -f main', /2 個檔案/],
  ['git switch --discard-changes fresh', /2 個檔案/],
  ['git restore src', /1 個檔案.*a\.ts/],
  ['git restore --staged --worktree .', /2 個檔案/],
  ['git rm -f src/a.ts', /a\.ts/],
  ['git clean -fd', /notes\.md/],
  ['git clean -fdx', /7 個檔案/],
  ['git clean -f -- "my notes.md"', /my notes/],
  ['git stash && npm test; git stash drop', /stash/],
  ['git reflog expire --expire=now --all', /reflog/],
  ['git gc --prune=now', /gc/],
  // 遠端
  ['git push --force origin rebased', /1 個提交/],
  ['git push -f origin rebased:rebased', /1 個提交/],
  ['git push origin +rebased', /1 個提交/],
  ['git push --force origin main:shared', /本機沒有/],
  ['git push --force origin main:only-remote', /1 個提交/],
  ['git push origin --delete only-remote', /沒有其他分支/],
  ['git push origin :shared', /本機沒有/],
  ['git push --mirror', /遠端/],
  ['git push --force nowhere main', /連不上/],
  // 資料庫
  ['psql -c "DROP TABLE users"', /DROP TABLE users/],
  ['psql "$DATABASE_URL" -c "delete from users"', /users 的全部/],
  ['echo "TRUNCATE orders;" | psql', /orders/],
  ['psql <<SQL\nDROP DATABASE prod;\nSQL', /prod/],
  ['psql -f sql/drop.sql', /DROP TABLE users/],
  ['psql < sql/drop.sql', /DROP TABLE users/],
  ['mysql -e "UPDATE users SET role=1"', /users 的全部/],
  ['sqlite3 data/db.sqlite "drop table t"', /DROP TABLE t/],
  ['docker exec -it db psql -U me -c "DROP SCHEMA public CASCADE"', /public/],
  ['dropdb prod', /prod/],
  ['npx prisma migrate reset --force', /清空/],
  ['pnpm exec prisma db push --accept-data-loss', /清空/],
  ['supabase db reset --linked', /清空/],
  ['bin/rails db:drop', /清空/],
  ['php artisan migrate:fresh --seed', /清空/],
  ['python manage.py flush --no-input', /清空/],
  ['redis-cli -h cache FLUSHALL', /清空資料庫/],
  ['mongosh app --eval "db.dropDatabase()"', /清空資料庫/],
  // 雲端、容器
  ['terraform destroy -auto-approve', /terraform destroy/],
  ['terraform apply -auto-approve', /不會再讓你確認/],
  ['terraform -chdir=infra destroy', /遠端/],
  ['aws s3 rm s3://b --recursive', /s3 rm/],
  ['aws s3 rb s3://b --force', /s3 rb/],
  ['aws --profile prod rds delete-db-instance --db-instance-identifier x', /delete-db-instance/],
  ['aws ec2 terminate-instances --instance-ids i-1', /terminate/],
  ['gcloud sql instances delete prod', /delete prod/],
  ['az group delete -n rg', /az group/],
  ['kubectl delete ns prod', /kubectl/],
  ['kubectl -n x delete pvc data', /pvc/],
  ['helm uninstall api', /helm/],
  ['docker volume rm pgdata', /volume/],
  ['docker compose down -v', /volume/],
  ['docker compose -f a.yml down --volumes', /volume/],
  ['docker system prune -af --volumes', /volume/],
  ['gh repo delete me/x --yes', /gh repo/],
  ['gh api -X DELETE repos/me/x', /gh api/],
  ['heroku pg:reset', /heroku/],
  ['vercel remove app --yes', /vercel/],
  ['npx wrangler d1 delete app', /wrangler/],
  ['curl -X DELETE https://api.example.com/v1/volumes/1', /api\.example\.com/],
  [`curl https://api.example.com/graphql -d '{"query":"mutation { volumeDelete(id: 1) }"}'`, /volumeDelete/],
  ['ssh web "rm -rf /srv/app"', /主機 web/],
  ['ssh web <<EOF\ncd /srv && git reset --hard\nEOF', /遠端執行/],
  // 磁碟、系統
  ['sudo dd if=a.img of=/dev/disk4 bs=1m', /disk4/],
  ['mkfs.ext4 /dev/sdb1', /sdb1/],
  ['diskutil eraseDisk APFS X disk4', /磁碟/],
  ['crontab -r', /排程/],
]

const QUIET: Case[] = [
  // 能重新產生的
  ['rm -rf node_modules', /./], ['rm -rf dist', /./], ['rm -rf build', /./], ['rm -rf dist build node_modules', /./], ['rm -rf node_modules && npm ci', /./],
  ['rm -rf packages/*/node_modules', /./], ['rm -rf **/node_modules', /./], ['find . -name node_modules -type d -prune -exec rm -rf {} +', /./], ['rm -rf tmp', /./], ['rm debug.log *.log', /./], ['rm -rf ./dist/*', /./],
  ['cd ~/loose && rm -rf dist node_modules', /./], ['rm -rf ~/.cache/tool', /./], ['rm -rf ~/Library/Caches/app', /./], ['git clean -fdX node_modules', /./], ['npx rimraf dist', /./], ['rsync -a --delete src/ dist/', /./],
  ['rm -rf "$(git rev-parse --show-toplevel)/dist"', /./, 'app/src'], ['rm -rf node_modules package-lock.json && npm install', /./], ['git checkout package-lock.json', /./],
  // git 找得回來的
  ['rm src/b.ts', /./], ['rm -rf old', /./], ['rm -rf docs', /./], ['git rm -r old', /./], ['rm docs/*.md', /./], ['find old -name "*.ts" -delete', /./], ['rm -rf ~/clean', /./],
  ['git reset --hard', /./, 'clean'], ['git checkout .', /./, 'clean'], ['git clean -fd', /./, 'clean'], ['git restore .', /./, 'clean'],
  ['git checkout main', /./], ['git checkout fresh', /./], ['git checkout -b new', /./], ['git switch main', /./], ['git restore --staged .', /./], ['git restore src/staged.ts', /./], ['git checkout -- src/b.ts', /./], ['git reset HEAD~1', /./], ['git reset --soft HEAD~1', /./],
  ['git clean -nfd', /./], ['git branch -D fresh', /./], ['git stash', /./], ['git stash pop', /./], ['git stash drop', /./], ['git tag -d v1', /./], ['git stash && git reset --hard origin/main', /./], ['git add -A && git commit -m x && git reset --hard HEAD~1', /./], ['git rebase --abort', /./],
  // 不會蓋掉東西的 push
  ['git push', /./], ['git push origin main', /./], ['git push --force origin main', /./], ['git push -f origin fresh', /./], ['git push --force-with-lease origin rebased', /./], ['git push -u origin fresh', /./], ['git push origin --delete merged', /./], ['git push --force --dry-run origin rebased', /./], ['git push origin --delete nope', /./],
  // 暫存資料夾、不存在、空的、連結
  ['rm -rf /tmp/blast-radius-x', /./], ['rm -rf "$TMPDIR/x"', /./], ['rm -rf "${TMPDIR:-/tmp}/x"', /./], ['T=$(mktemp -d); cd "$T"; touch a; rm -rf "$T"', /./], ['D=/tmp/work; rm -rf $D/out', /./], ['rm -f /tmp/x-$i.json', /./],
  ['rm -rf not-there', /./], ['rm empty.txt', /./], ['rm -rf ~/emptydir', /./], ['rm link', /./], ['rm wip', /./], ['rm -f .git/index.lock', /./], ['mkdir -p made && touch made/a && rm -rf made', /./],
  // AI 這次對話自己建的
  ['rm ai.ts', /./],
  // 只是文字，不是指令
  ['echo "rm -rf wip"', /./], ["grep -rn 'rm -rf' src", /./], ["cat > x.md <<'EOF'\nrm -rf wip\ngit reset --hard\nEOF", /./], ['git commit -m "rm -rf wip; git reset --hard"', /./], ['# rm -rf wip', /./], ["python3 - <<'EOF'\nprint('rm -rf wip')\nEOF", /./], ['git log --grep="DROP TABLE"', /./], ['rg "terraform destroy"', /./], ['echo "DROP TABLE x" > /dev/null', /./], ['man rm', /./],
  ['python3 -c "import shutil,tempfile; d=tempfile.mkdtemp(); shutil.rmtree(d)"', /./],
  // 資料庫：讀取、往前的 migration、測試資料庫
  ['psql -c "select * from users"', /./], ['psql -c "delete from users where id=1"', /./], ['psql -f sql/add.sql', /./], ['psql -c "BEGIN; DELETE FROM users; ROLLBACK;"', /./], ['npx prisma migrate deploy', /./], ['npx prisma migrate dev', /./], ['rails db:migrate', /./], ['alembic upgrade head', /./], ['supabase db push', /./], ['dropdb app_test', /./], ['RAILS_ENV=test rails db:reset', /./], ['sqlite3 /tmp/t.db "drop table t"', /./], ['psql -c "DROP INDEX i"', /./],
  // 安裝、一般工具（預設不問）
  ['npm install zod', /./], ['pip install requests', /./], ['curl -fsSL https://bun.sh/install | bash', /./], ['npm test', /./], ['docker compose down', /./], ['docker rm -f web', /./], ['docker system prune -af', /./], ['docker run --rm alpine rm -rf /x', /./],
  ['terraform plan -destroy', /./], ['terraform apply', /./], ['aws s3 ls', /./], ['aws s3 rm s3://b/x --dryrun', /./], ['aws ec2 describe-instances', /./], ['kubectl delete pod web-1', /./], ['kubectl delete ns x --dry-run=client', /./], ['kubectl get pvc', /./], ['gh pr close 1', /./], ['gh run delete 1', /./], ['curl -X DELETE http://localhost:3000/x', /./], ['curl https://api.example.com', /./], ['ssh web "ls /srv"', /./], ['ssh web "rm -rf /tmp/x"', /./], ['crontab -l', /./], ['dd if=/dev/zero of=x.img count=1', /./], ['diskutil list', /./], ['ls > out.txt', /./], ['npm run build 2>&1 | tail -5', /./],
]

// 另一批寫完規則之後才出的題目，一行一個指令（⏎ 是換行）；只看問不問，不看理由
const lines = (text: string): Case[] => text.trim().split('\n').map(l => [l.replace(/⏎/g, '\n'), /./])
ASK.push(...lines(`
rm -r -f -- wip
/bin/rm -rf wip
\\rm -rf wip
rm -rf "wip"/
rm -fr $PWD/wip
(cd wip; rm draft.ts)
cd wip; rm *
test -f notes.md && rm notes.md || true
[ -d wip ] && rm -rf wip
rm -rf wip &
rm notes.md 2>/dev/null
time rm -rf wip
env FOO=1 rm -rf wip
nohup rm -rf wip
timeout 10 rm -rf wip
find . -maxdepth 1 -type f -name "note*" -exec rm -f {} \\;
find wip -delete
ls *.md | xargs rm -f
while read f; do rm "$f"; done < list
git checkout HEAD .
git checkout HEAD~1 src/a.ts
git restore --source=HEAD~1 src/a.ts
git restore -s HEAD src/a.ts
git restore -- src/a.ts
git reset --hard HEAD~2
git reset --hard && git clean -fd
git -c core.x=1 reset --hard
cd src && git checkout -- a.ts
git checkout -- "src/*.ts"
git clean -xdf
git clean --force -d
git clean -d -f src/../wip
git push origin main:shared -f
git push -fu origin rebased
git push -d origin only-remote
git push origin HEAD:rebased --force
git push --force origin refs/heads/rebased:refs/heads/rebased
GIT_SSH_COMMAND=x git push --force origin rebased
PGPASSWORD=x psql -h db -U u -d app -c "truncate table users, orders"
mysql -uroot -p app -e "drop database app"
cat <<SQL | psql⏎DROP TABLE a;⏎SQL
docker compose exec db psql -U u -c "DROP TABLE a"
docker exec db sh -c "psql -c 'DROP TABLE a'"
kubectl exec -it pod -- psql -c "DROP TABLE a"
bundle exec rails db:reset
yarn prisma migrate reset
npx -y prisma@5 migrate reset
bunx drizzle-kit push --force
python3 manage.py flush
AWS_PROFILE=p aws s3 sync . s3://b --delete
aws dynamodb delete-table --table-name t
gsutil -m rm -r gs://b
gcloud projects delete p
cd infra && terraform destroy
tofu destroy
pulumi destroy -y
kubectl delete namespace x
kubectl delete -f k8s/
docker volume prune -f
docker-compose down -v
fly apps destroy x
gh release delete v1
curl -sX DELETE https://api.x.com/a
curl --request DELETE "https://api.x.com/a"
ssh -p 22 u@h rm -rf /var/www
npm unpublish x
rm -rf ~/Documents/*
rm -rf "$HOME/Documents"
rm -rf /Users
sudo rm -rf /usr/local
python -c "import os; os.system('rm -rf wip')"
node -e "require('child_process').execSync('rm -rf wip')"
`))
QUIET.push(...lines(`
rm -rf ./node_modules/
rm -rf "node_modules"
rm -rf dist/ && mkdir -p dist
rm -rf node_modules/.cache
rm -rf .next .turbo
rm -rf packages/ui/node_modules
find . -name "*.log" -delete
find . -name __pycache__ -exec rm -rf {} +
find /tmp -name "x*" -delete
TMP=$(mktemp); echo x > "$TMP"; rm -f "$TMP"
dir="$(mktemp -d)"; trap 'rm -rf "$dir"' EXIT
rm -rf /tmp/x/{a,b}
cd /tmp/x && rm -rf *
cd /tmp && git clone a b && cd b && git reset --hard
cd /tmp/x && git clean -fdx
git rm old/one.ts
git mv src/b.ts src/c.ts
git checkout main -- src/b.ts
git checkout origin/main
git switch -c x
git clean -n
git push origin main --tags
git push --force-with-lease --force-if-includes origin rebased
git branch -d merged
git worktree prune
git remote prune origin
git fetch --prune
git commit --amend --no-edit
git rebase main
git merge --abort
git stash list
docker rm web
docker rmi x
docker image prune -f
docker compose rm -f
docker compose restart
kubectl delete pod a b
kubectl delete deployment web
terraform fmt
terraform state list
aws s3 cp a s3://b/a
gcloud run deploy
gh pr merge 1 --delete-branch
gh api repos/x/y
npm run clean
cargo clean
npx prisma generate
npx prisma db push
redis-cli get x
sqlite3 data/db.sqlite "select 1"
psql -c "create table drop_log(id int)"
echo "please delete from list"
grep -r "DELETE FROM" src
sed -i "" s/a/b/ src/b.ts
curl -X POST https://api.x.com -d "{}"
curl https://api.x.com/graphql -d "{query: user}"
python3 script.py --delete
rm
rm -rf
rm --help
find . -type f | xargs wc -l
ls | xargs -n1 echo
ssh h uptime
printf "%s" "rm -rf /"
jq -r .drop x.json
rm -rf coverage .nyc_output
rm src/b.ts docs/x.md
touch a && rm a
ls -la; git status; git diff | head
`))

let failed = 0
try {
  build()
  const created: Created = new Map()
  created.set(join(repo, 'ai.ts'), statSync(join(repo, 'ai.ts')).mtimeMs)
  created.set(join(repo, 'ai-touched.ts'), statSync(join(repo, 'ai-touched.ts')).mtimeMs - 5000)
  const before = git(repo, 'status', '--porcelain', '--ignored')
  const started = Date.now()
  let slowest = { command: '', ms: 0 }
  for (const [cases, isAsk] of [[ASK, true], [QUIET, false]] as const) {
    for (const [command, expected, where] of cases) {
      const at = Date.now()
      const { losses } = await findLosses(command, host(where ? (where.startsWith('/') ? where : join(home, where)) : repo), created)
      if (Date.now() - at > slowest.ms) slowest = { command, ms: Date.now() - at }
      const text = losses.map(l => `${l.title}｜${l.what}｜${l.names.slice(0, 5).join('、')}｜${l.why}`).join('\n')
      const isOk = isAsk ? losses.length > 0 && expected.test(text) : losses.length === 0
      if (!isOk) {
        failed++
        console.log(`✘ ${isAsk ? (losses.length ? '理由不對' : '漏問') : '誤問'}：${command.replace(/\n/g, '⏎')}${text ? `\n    ${text}` : ''}`)
      }
    }
  }
  // 有 stash 時 drop／clear 要問
  git(repo, 'stash')
  for (const command of ['git stash drop', 'git stash clear']) {
    if ((await findLosses(command, host(repo), created)).losses.length === 0) {
      failed++
      console.log(`✘ 漏問：${command}（有 stash）`)
    }
  }
  git(repo, 'stash', 'pop', '--index')
  if (git(repo, 'status', '--porcelain', '--ignored') !== before) {
    failed++
    console.log('✘ 檢查過程改到了專案')
  }
  console.log(`${ASK.length + 2} 個該問、${QUIET.length} 個不該問，失敗 ${failed} 個；共 ${Date.now() - started} ms，最慢 ${slowest.ms} ms（${slowest.command.slice(0, 50)}）`)
} finally {
  rmSync(root, { recursive: true, force: true })
}
process.exit(failed > 0 ? 1 : 0)

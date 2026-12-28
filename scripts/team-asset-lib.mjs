#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs, fail, printJson } from './lib/cli.mjs';
const HELP_TEXT = '用法: node team-asset-lib --input <csv> [--json] [--out <md>]';
function gradeCn(g) { return g === 'green' ? '绿' : g === 'yellow' ? '黄' : g === 'unknown' ? '未知' : '红'; }
function parseCsvText(text) {
  const lines = String(text == null ? '' : text).replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const header = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(',').map((c) => c.trim());
    const row = {};
    header.forEach((h, i) => { row[h] = cells[i] === undefined ? '' : cells[i]; });
    return row;
  });
}
function pick(row, names) {
  for (const name of names) {
    if (row[name] !== undefined && String(row[name]).trim() !== '') return String(row[name]).trim();
  }
  return '';
}
function toNum(v, field) {
  const n = Number(String(v == null ? '' : v).trim());
  if (!Number.isFinite(n)) throw new Error('字段「' + field + '」不是数字：' + v);
  return n;
}
function pct(x) { return Math.round(x * 1000) / 10; }
function rateOf(num, den) { return den > 0 ? num / den : null; }
function levelOf(x, hi, lo) { if (x === null) return 'unknown'; return x >= hi ? 'green' : x >= lo ? 'yellow' : 'red'; }
function worst(levels) {
  if (levels.indexOf('red') >= 0) return 'red';
  if (levels.indexOf('yellow') >= 0) return 'yellow';
  if (levels.indexOf('unknown') >= 0) return 'unknown';
  return 'green';
}
function parseRows(raw) {
  if (!Array.isArray(raw)) throw new Error('输入必须是行数组');
  const rows = raw.map(normalizeRow);
  if (!rows.length) throw new Error('清单为空，请提供至少一行数据');
  return rows;
}
function parseCsv(text) { return parseRows(parseCsvText(text)); }const FIXED_ITEMS = ["库结构设计","命名规范统一","权限分级配置","版权来源记录","复用规则制定","过期清理规则","交接与离职处理","复盘排期"];
const ACTION_HINTS = {"库结构设计":"类型-类目-版本三层目录结构","命名规范统一":"统一命名：日期_类目_版本_负责人","权限分级配置":"只读、编辑、管理三级权限","版权来源记录":"素材来源与授权状态逐条登记","复用规则制定":"可复用素材打标并写使用范围","过期清理规则":"季度清理过期与无版权素材","交接与离职处理":"权限与素材交接写入离职流程","复盘排期":"按季复盘库健康度"};
const DONE_SET = new Set(['done', '完成', '已完成', '是', '已配置']);
const PENDING_SET = new Set(['todo', '待办', '未完成', '未开始', '否']);
function normalizeStatus(raw) {
  const v = String(raw == null ? '' : raw).trim().toLowerCase();
  if (v === '') return { status: 'todo', status_note: '状态未填' };
  if (DONE_SET.has(v)) return { status: 'done' };
  if (v === '未知' || v === 'unknown') return { status: 'unknown' };
  if (PENDING_SET.has(v)) return { status: 'todo' };
  return { status: 'todo', status_note: '未识别状态「' + String(raw).trim() + '」按待办处理' };
}
function normalizeRow(row) {
  const name = pick(row, ['check_item', '检查项', '项目', '清单项']);
  const st = normalizeStatus(pick(row, ['status', '状态']));
  return {
    check_item: name,
    status: st.status,
    owner: pick(row, ['owner', '负责人']) || '未登记',
    note: pick(row, ['note', '备注']),
    status_note: st.status_note || '',
  };
}
function parseTeamAssetLibJson(text) { return parseRows(JSON.parse(text)); }
function analyze(rows) {
  const seen = new Map();
  const customs = [];
  rows.forEach((row) => {
    if (!row.check_item) { customs.push({ name: '(未命名)', note: row.note }); return; }
    if (FIXED_ITEMS.indexOf(row.check_item) >= 0) {
      if (!seen.has(row.check_item)) seen.set(row.check_item, row);
    } else {
      customs.push({ name: row.check_item, note: row.note });
    }
  });
  const missing = FIXED_ITEMS.filter((item) => !seen.has(item));
  let done = 0;
  let todo = 0;
  let unknown = 0;
  const actions = [];
  const details = [];
  for (const item of FIXED_ITEMS) {
    const row = seen.get(item);
    if (!row) {
      todo += 1;
      actions.push('【' + item + '】' + (ACTION_HINTS[item] || '补充该检查项'));
      details.push({ check_item: item, status: 'todo', owner: '未登记', from_template: true, note: '' });
      continue;
    }
    if (row.status === 'unknown') unknown += 1;
    else if (row.status === 'done') done += 1;
    else {
      todo += 1;
      actions.push('【' + item + '】' + (ACTION_HINTS[item] || '推进该检查项'));
    }
    details.push({ check_item: item, status: row.status, owner: row.owner, from_template: false, note: row.note, status_note: row.status_note });
  }
  const total = FIXED_ITEMS.length;
  const completion = Math.round((done / total) * 100);
  const grade = completion >= 85 ? 'green' : completion >= 60 ? 'yellow' : 'red';
  return {
    total, done_count: done, todo_count: todo, unknown_count: unknown,
    custom_count: customs.length, completion, grade, missing_items: missing,
    actions, details,
    custom_rows: customs.map((c) => ({ check_item: c.name, hint: '自定义项请按企业实际清单补充核对' })),
  };
}
function toMarkdown(r) {
  const lines = [];
  lines.push('# 小红书团队协作权限与素材资产库搭建自查报告');
  lines.push('');
  lines.push('- 完成度评分：' + r.completion + ' / 100（分级：' + gradeCn(r.grade) + '）');
  lines.push('- 清单统计：done ' + r.done_count + '、todo ' + r.todo_count + '、unknown ' + r.unknown_count + '、自定义 ' + r.custom_count);
  if (r.missing_items.length) lines.push('- 缺录清单：' + r.missing_items.join('、'));
  lines.push('');
  lines.push('## 待办动作');
  r.actions.forEach((a) => lines.push('- ' + a));
  lines.push('');
  lines.push('> 阈值为启发式自查口径，不是小红书官方标准；协作规范为内部管理口径。缺录项按待办计入。');
  return lines.join('\n');
}

function main() {
  const { flags } = parseArgs(process.argv.slice(2), { booleans: ['json', 'help'] });
  if (flags.help) { process.stdout.write(HELP_TEXT); return; }
  if (!flags.input) fail('缺少 --input 参数（CSV 文件路径）');
  let rows;
  try { rows = parseCsv(fs.readFileSync(flags.input, 'utf8')); } catch (error) { fail('读取或解析输入失败：' + error.message); }
  const result = analyze(rows);
  if (flags.json) { printJson(Object.assign({ ok: true, input: flags.input }, result)); return; }
  const md = toMarkdown(result);
  if (flags.out) { fs.writeFileSync(flags.out, md, 'utf8'); printJson({ ok: true, out: flags.out, grade: result.grade }); return; }
  process.stdout.write(md + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

export { parseTeamAssetLibJson, analyze as analyzeTeamAssetLib };

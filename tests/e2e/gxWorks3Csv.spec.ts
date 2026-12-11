// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import type { FlowNodeData, FlowSerializable } from '../../src/types/flow';

function station(modelName: string, stationType: FlowNodeData['stationType'], stationNumber?: number) {
  return {
    id: `${stationType}-${modelName}`,
    type: 'deviceClass',
    position: { x: 100, y: (stationNumber ?? 4) * 100 },
    data: { label: modelName, modelName, stationType, stationNumber, deviceClass: 'B', cycleSetting: 'BASIC' }
  };
}

async function importFlow(page: Page, nodes: ReturnType<typeof station>[]) {
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({
    name: 'flowchart.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ nodes, edges: [], communicationMode: 'unicast' }))
  });
  await expect(page.getByLabel('Station Number: 0 (Master - Fixed)')).toBeVisible();
}

async function downloadFile(page: Page, format: 'JSON' | 'GX Works3 CSV', fileName: string) {
  const downloaded = page.waitForEvent('download');
  await chooseExport(page, format);
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe(fileName);
  return readFile(await file.path());
}

async function chooseExport(page: Page, format: 'JSON' | 'GX Works3 CSV') {
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: format }).click();
}

function downloadCsv(page: Page) {
  return downloadFile(page, 'GX Works3 CSV', 'GXWorks3_ConfigInfo.csv');
}

function stationListCsv(master: 'RJ71GN11-T2' | 'MXR300-16', stations: Record<string, string>[], multicast = false) {
  const mxr = master === 'MXR300-16';
  const ids = [
    'No', 'ObjectN', 'ModelN', 'STA#', 'STAType', mxr ? 'NetworkLabel' : 'MotionControlSTA',
    ...['RX', 'RY', 'RWr', 'RWw', 'LB', 'LW'].flatMap(name => [`${name}_P`, `${name}_S`, `${name}_E`]),
    'AutoParam', 'AutoParamDetail', 'PDOMapping', 'IPAddress', 'SubnetMask', 'DefaultGateway',
    'Reserved/ErrInvalidSTA', 'NetworkSynchronousCOM', 'COMPeriod_RXRYRWrRWw', 'COMPeriod_LBLW',
    'Alias', 'Comment', 'STA-SpecificMode', 'CC-LinkIETSNClass',
    ...(mxr ? ['CyclicTransmissionDistribution'] : [])
  ];
  const rows = [
    ['[FunctionN]', 'Exporting a list of stations'],
    ['[OutputType]', 'CSV'],
    ['[Version]', '1', '0'],
    ['[NetworkType]', 'CC-Link IE TSN'],
    ['[MasterStation]', master],
    ['[IPAddressInputFormat]', '10'],
    ['[Language]', 'ja'],
    ['[Mode]', multicast ? 'オンライン(マルチキャストモード)' : 'オンライン(ユニキャストモード)'],
    ['[PathMethod]', 'ライン/スター'],
    ['[CyclicTransmissionTime]', 'RX/RY/RWr/RWwと連動'],
    ['[Data]'],
    ids.map(id => `[${id}]`),
    ids.map(() => ''),
    ids,
    ...[{ ModelN: '自局', 'STA#': '0', STAType: 'マスタ局' }, ...stations]
      .map((row, index) => ids.map(id => id === 'No' ? index : row[id] ?? ''))
  ];
  return Buffer.from('\ufeff' + rows.map(row => row.join('\t')).join('\r\n') + '\r\n', 'utf16le');
}

async function uploadCsv(page: Page, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({ name: 'ConfigInfo.csv', mimeType: 'text/csv', buffer });
}

async function downloadFlow(page: Page): Promise<FlowSerializable> {
  const bytes = await downloadFile(page, 'JSON', 'flowchart.json');
  return JSON.parse(bytes.toString('utf8'));
}

test('GX Works3 CSV downloads a UTF-16LE 38-column station list with CSP+ allocations', async ({ page }) => {
  await importFlow(page, [
    station('RJ71GN11-T2', 'master', 0),
    station('MR-J5-G', 'remote', 7),
    station('RJ71GN11-T2', 'local', 2),
    station('スイッチ', 'switch-classB')
  ]);
  const bytes = await downloadCsv(page);
  expect([...bytes.subarray(0, 4)]).toEqual([0xff, 0xfe, 0x5b, 0x00]);
  const text = bytes.toString('utf16le').slice(1);
  expect(text.endsWith('\r\n')).toBe(true);
  expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  const rows = text.slice(0, -2).split('\r\n').map(line => line.split('\t'));
  expect(rows.slice(0, 11)).toEqual([
    ['[FunctionN]', 'Exporting a list of stations'],
    ['[OutputType]', 'CSV'],
    ['[Version]', '1', '0'],
    ['[NetworkType]', 'CC-Link IE TSN'],
    ['[MasterStation]', 'RJ71GN11-T2'],
    ['[IPAddressInputFormat]', '10'],
    ['[Language]', 'ja'],
    ['[Mode]', 'オンライン(ユニキャストモード)'],
    ['[PathMethod]', 'ライン/スター'],
    ['[CyclicTransmissionTime]', 'RX/RY/RWr/RWwと連動'],
    ['[Data]']
  ]);
  expect(rows.slice(11).map(row => row.length)).toEqual([38, 38, 38, 38, 38, 38]);
  expect(rows[14].slice(0, 6)).toEqual(['0', '自局', '自局', '0', 'マスタ局', '']);
  expect(rows[15].slice(0, 18)).toEqual([
    '1', 'RJ71GN11-T2', 'RJ71GN11-T2', '2', 'ローカル局', '0',
    '32', '0000', '001F', '32', '0000', '001F', '16', '0000', '000F', '16', '0000', '000F'
  ]);
  expect(rows[16].slice(0, 18)).toEqual([
    '2', 'MR-J5-G', 'MR-J5-G', '7', 'リモート局', '0',
    '', '', '', '', '', '', '24', '0010', '0027', '20', '0010', '0023'
  ]);
  expect(rows[16].slice(27)).toEqual([
    '', '', '', '設定なし', '同期しない', '基本周期', '', '', '', '', 'CC-Link IE TSN Class B'
  ]);
});

test('GX Works3 CSV leaves unknown profile points blank without showing a warning', async ({ page }) => {
  await importFlow(page, [
    station('RJ71GN11-T2', 'master', 0),
    station('MR-J5-G', 'remote', 1),
    station('UNKNOWN-TSN', 'remote', 2)
  ]);
  const bytes = await downloadCsv(page);
  const [, servo, unknown] = bytes.toString('utf16le').split('\r\n').slice(14).map(line => line.split('\t'));
  expect(servo.slice(12, 18)).toEqual(['24', '', '', '20', '', '']);
  expect(unknown.slice(6, 18)).toEqual(Array(12).fill(''));
  await expect(page.getByRole('alert')).not.toContainText('リンクデバイス点数が不明');
});

test('GX Works3 CSV uses the 39-column MXR layout for MXR masters', async ({ page }) => {
  await importFlow(page, [
    station('MXR300-16', 'master', 0),
    station('RJ71GN11-T2', 'local', 1),
    station('MR-J5-G', 'remote', 3)
  ]);
  const rows = (await downloadCsv(page)).toString('utf16le').slice(1, -2).split('\r\n').map(line => line.split('\t'));
  expect(rows[4]).toEqual(['[MasterStation]', 'MXR300-16']);
  expect(rows.slice(11).map(row => row.length)).toEqual([39, 39, 39, 39, 39, 39]);
  expect([rows[11][5], rows[11][38], rows[13][5], rows[13][38]]).toEqual([
    '[NetworkLabel]', '[CyclicTransmissionDistribution]', 'ネットワークラベル', 'サイクリック伝送分散設定'
  ]);
  expect([rows[14][5], rows[14][38]]).toEqual(['0', '']);
  expect([rows[16][5], rows[16][37], rows[16][38]]).toEqual(['0', 'CC-Link IE TSN Class B', '分散しない']);
});

test('GX Works3 CSV maps generic local and remote stations to GX Works3 generic stations', async ({ page }) => {
  await importFlow(page, [
    station('MXR300-16', 'master', 0),
    station('generic-remote', 'remote', 4),
    station('汎用ローカル局', 'local', 5)
  ]);
  const rows = (await downloadCsv(page)).toString('utf16le').slice(1, -2).split('\r\n').map(line => line.split('\t'));
  expect(rows.slice(15).map(row => row.slice(1, 5))).toEqual([
    ['汎用リモート局', '汎用リモート局', '4', 'リモート局'],
    ['汎用ローカル局', '汎用ローカル局', '5', 'ローカル局']
  ]);
});

test('GX Works3 CSV rejects duplicate station numbers before downloading', async ({ page }) => {
  await importFlow(page, [
    station('RJ71GN11-T2', 'master', 0),
    station('RJ71GN11-T2', 'local', 1),
    station('MR-J5-G', 'remote', 1)
  ]);
  const downloads: string[] = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await chooseExport(page, 'GX Works3 CSV');
  await expect(page.getByRole('alert')).toContainText('局番 1 が重複しています。');
  expect(downloads).toEqual([]);
});

test('GX Works3 CSV imports RJ71 stations and saves the cyclic data size used for validation', async ({ page }) => {
  await importFlow(page, [station('MXR300-16', 'master', 0)]);
  await uploadCsv(page, stationListCsv('RJ71GN11-T2', [
    {
      ModelN: 'RJ71GN11-T2', 'STA#': '4', STAType: 'ローカル局', 'CC-LinkIETSNClass': 'CC-Link IE TSN Class B',
      COMPeriod_RXRYRWrRWw: '中速周期', RX_P: '32', RY_P: '128', RWr_P: '20', RWw_P: '256', LB_P: '48', LW_P: '7',
      IPAddress: '192.0.2.4'
    },
    {
      ModelN: 'FR-E800-SCE', 'STA#': '1', STAType: 'リモート局', 'CC-LinkIETSNClass': 'CC-Link IE TSN Class A',
      COMPeriod_RXRYRWrRWw: '低速周期', RWr_P: '12'
    }
  ], true));
  await expect(page.getByRole('alert')).toContainText('局一覧を取り込みました');
  await expect(page.getByLabel('Station Number: 0 (Master - Fixed)')).toBeVisible();
  const flow = await downloadFlow(page);
  expect(flow.communicationMode).toBe('multicast');
  expect(flow.edges).toEqual([]);
  expect(flow.nodes.map(node => node.data)).toMatchObject([
    { modelName: 'RJ71GN11-T2', isMaster: true, stationType: 'master', stationNumber: 0 },
    { modelName: 'FR-E800-SCE', stationType: 'remote', stationNumber: 1, cycleSetting: 'LOW', deviceClass: 'A', cyclicDataBytes: 24 },
    { modelName: 'RJ71GN11-T2', stationType: 'local', stationNumber: 4, cycleSetting: 'MID', deviceClass: 'B', cyclicDataBytes: 64 }
  ]);
  expect(JSON.stringify(flow)).not.toContain('192.0.2.4');
});

test('GX Works3 CSV imports MXR generic stations without counting the unsupported expansion unit', async ({ page }) => {
  await page.goto('/');
  await uploadCsv(page, stationListCsv('MXR300-16', [
    { ModelN: '汎用リモート局', 'STA#': '4', STAType: 'リモート局', RX_P: '16', RWr_P: '8' },
    { ModelN: '汎用ローカル局', 'STA#': '5', STAType: 'ローカル局', RX_P: '0' },
    { ModelN: '汎用増設ユニット', 'STA#': '-', STAType: '-', RWr_P: '8' }
  ]));
  await expect(page.getByRole('alert')).toContainText('汎用増設ユニット1台とその点数は取り込んでいません');
  const flow = await downloadFlow(page);
  expect(flow.nodes.map(node => node.data)).toMatchObject([
    { modelName: 'MXR300-16', stationType: 'master', imageUrl: expect.stringMatching(/devices\/MXR300-16\.bmp$/) },
    { label: '汎用リモート局', stationType: 'remote', stationNumber: 4, cyclicDataBytes: 18, imageUrl: expect.stringMatching(/devices\/generic-remote\.bmp$/) },
    { label: '汎用ローカル局', stationType: 'local', stationNumber: 5, cyclicDataBytes: 0, imageUrl: expect.stringMatching(/devices\/generic-local\.bmp$/) }
  ]);
  expect(flow.nodes[1].data).not.toHaveProperty('modelName');
  expect(flow.nodes[2].data).not.toHaveProperty('modelName');
});

test('GX Works3 CSV imports unknown models as named generic stations and exports the CSV model name', async ({ page }) => {
  await page.goto('/');
  await uploadCsv(page, stationListCsv('RJ71GN11-T2', [
    { ModelN: 'ABC-123', 'STA#': '1', STAType: 'リモート局', RX_P: '16' }
  ]));
  await expect(page.getByRole('alert')).toBeVisible();
  const flow = await downloadFlow(page);
  expect(flow.nodes[1].data).toMatchObject({
    label: 'ABC-123', stationType: 'remote', imageUrl: expect.stringMatching(/devices\/generic-remote\.bmp$/)
  });
  expect(flow.nodes[1].data).not.toHaveProperty('modelName');

  const rows = (await downloadCsv(page)).toString('utf16le').split('\r\n').map(line => line.split('\t'));
  expect(rows.find(row => row[3] === '1')?.slice(1, 5)).toEqual(['ABC-123', 'ABC-123', '1', 'リモート局']);
});

test('GX Works3 CSV rejects invalid point counts without replacing the existing configuration', async ({ page }) => {
  await importFlow(page, [station('MXR300-16', 'master', 0)]);
  await uploadCsv(page, stationListCsv('RJ71GN11-T2', [
    { ModelN: 'RJ71GN11-T2', 'STA#': '1', STAType: 'ローカル局', RWr_P: '3' }
  ]));
  await expect(page.getByRole('alert')).toContainText('16行目: RWrの点数は4点単位の整数');
  const flow = await downloadFlow(page);
  expect(flow.nodes.map(node => node.data.modelName)).toEqual(['MXR300-16']);
});

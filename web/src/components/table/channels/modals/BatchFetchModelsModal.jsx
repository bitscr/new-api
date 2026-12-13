/*
Copyright (C) 2026 bitscr

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For licensing inquiries, please open an issue at https://github.com/bitscr/new-api/issues
*/

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banner,
  Button,
  Empty,
  Input,
  Modal,
  Progress,
  Radio,
  RadioGroup,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import {
  IllustrationNoResult,
  IllustrationNoResultDark,
} from '@douyinfe/semi-illustrations';
import { IconSearch } from '@douyinfe/semi-icons';
import { API, showError, showInfo, showSuccess } from '../../../../helpers';
import { CHANNEL_OPTIONS } from '../../../../constants';
import { useIsMobile } from '../../../../hooks/common/useIsMobile';

const { Text } = Typography;

const CONCURRENCY_LIMIT = 5;
const PAGE_SIZE = 10;

const BatchFetchModelsModal = ({
  showBatchFetchModelsModal,
  setShowBatchFetchModelsModal,
  channels = [],
  selectedChannels = [],
  refresh,
  t,
}) => {
  const isMobile = useIsMobile();
  const [scope, setScope] = useState('enabled'); // 'enabled' | 'all' | 'current' | 'selected'
  const [filterMode, setFilterMode] = useState('no_models'); // 'no_models' | 'all' | 'has_models'
  const [keyword, setKeyword] = useState('');
  const [isFetching, setIsFetching] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [results, setResults] = useState([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const stopRef = useRef(false);

  const typeLabelMap = useMemo(() => {
    const map = new Map();
    (CHANNEL_OPTIONS || []).forEach((opt) => {
      map.set(opt.value, opt);
    });
    return map;
  }, []);

  useEffect(() => {
    if (!showBatchFetchModelsModal) {
      stopRef.current = true;
      setIsFetching(false);
    } else {
      if (selectedChannels && selectedChannels.length > 0) {
        setScope('selected');
      } else {
        setScope('enabled');
      }
    }
  }, [showBatchFetchModelsModal, selectedChannels]);

  const loadTargetChannels = async () => {
    if (scope === 'selected') {
      return (selectedChannels || []).filter((ch) => ch && ch.id > 0);
    }
    if (scope === 'current') {
      const list = [];
      (channels || []).forEach((ch) => {
        if (Array.isArray(ch.children)) {
          ch.children.forEach((child) => {
            if (child && child.id > 0) list.push(child);
          });
        } else if (ch && ch.id > 0) {
          list.push(ch);
        }
      });
      return list;
    }
    // Load all channels from backend by paging
    const statusParam = scope === 'enabled' ? 'enabled' : 'all';
    const all = [];
    let p = 1;
    const size = 100;
    while (true) {
      const res = await API.get(
        `/api/channel/?p=${p}&page_size=${size}&status=${statusParam}&id_sort=true&tag_mode=false`,
      );
      const { success, message, data } = res?.data || {};
      if (!success) {
        throw new Error(message || t('获取渠道列表失败'));
      }
      const items = data?.items || [];
      all.push(...items);
      const total = data?.total || 0;
      if (items.length < size || all.length >= total) {
        break;
      }
      p += 1;
    }
    return all;
  };

  const handleStartFetch = async () => {
    stopRef.current = false;
    setIsFetching(true);
    setResults([]);
    setSelectedRowKeys([]);
    setCurrentPage(1);

    let targets = [];
    try {
      targets = await loadTargetChannels();
    } catch (err) {
      showError(err.message || t('加载目标渠道失败'));
      setIsFetching(false);
      return;
    }

    if (targets.length === 0) {
      showInfo(t('没有符合条件的渠道'));
      setIsFetching(false);
      return;
    }

    const initialRows = targets.map((ch) => ({
      id: ch.id,
      name: ch.name || `#${ch.id}`,
      type: ch.type,
      status: ch.status,
      tag: ch.tag || '',
      group: ch.group || '',
      state: 'pending', // 'pending' | 'fetching' | 'success' | 'empty' | 'failed'
      modelCount: null,
      models: [],
      error: '',
    }));
    setResults(initialRows);
    setProgress({ completed: 0, total: initialRows.length });

    let completedCount = 0;
    const noModelIds = [];

    for (let i = 0; i < initialRows.length; i += CONCURRENCY_LIMIT) {
      if (stopRef.current) break;
      const batch = initialRows.slice(i, i + CONCURRENCY_LIMIT);
      const batchIds = new Set(batch.map((item) => item.id));

      setResults((prev) =>
        prev.map((row) =>
          batchIds.has(row.id) ? { ...row, state: 'fetching' } : row,
        ),
      );

      await Promise.all(
        batch.map(async (item) => {
          if (stopRef.current) return;
          try {
            const res = await API.get(`/api/channel/fetch_models/${item.id}`);
            const { success, message, data } = res?.data || {};
            const modelList = Array.isArray(data)
              ? data.map((m) => String(m || '').trim()).filter(Boolean)
              : [];
            if (success && modelList.length > 0) {
              setResults((prev) =>
                prev.map((row) =>
                  row.id === item.id
                    ? {
                        ...row,
                        state: 'success',
                        modelCount: modelList.length,
                        models: modelList,
                        error: '',
                      }
                    : row,
                ),
              );
            } else {
              noModelIds.push(item.id);
              setResults((prev) =>
                prev.map((row) =>
                  row.id === item.id
                    ? {
                        ...row,
                        state: success ? 'empty' : 'failed',
                        modelCount: 0,
                        models: [],
                        error:
                          message ||
                          (success ? t('上游返回 0 个模型') : t('获取模型失败')),
                      }
                    : row,
                ),
              );
            }
          } catch (err) {
            noModelIds.push(item.id);
            const errMsg =
              err?.response?.data?.message || err?.message || t('请求异常');
            setResults((prev) =>
              prev.map((row) =>
                row.id === item.id
                  ? {
                      ...row,
                      state: 'failed',
                      modelCount: 0,
                      models: [],
                      error: errMsg,
                    }
                  : row,
              ),
            );
          } finally {
            completedCount += 1;
            setProgress({
              completed: completedCount,
              total: initialRows.length,
            });
          }
        }),
      );
    }

    setSelectedRowKeys(Array.from(new Set(noModelIds)));
    setIsFetching(false);
    if (!stopRef.current) {
      showSuccess(
        t('批量获取模型完成：共检测 {{total}} 个渠道，其中 {{bad}} 个无模型/获取失败', {
          total: initialRows.length,
          bad: noModelIds.length,
        }),
      );
    }
  };

  const handleStopFetch = () => {
    stopRef.current = true;
    setIsFetching(false);
    showInfo(t('已停止批量获取模型'));
  };

  const noModelChannels = useMemo(
    () =>
      results.filter(
        (r) =>
          r.state === 'empty' ||
          r.state === 'failed' ||
          (r.modelCount !== null && r.modelCount === 0),
      ),
    [results],
  );

  const hasModelChannels = useMemo(
    () => results.filter((r) => r.state === 'success' && r.modelCount > 0),
    [results],
  );

  const filteredResults = useMemo(() => {
    let list = results;
    if (filterMode === 'no_models') {
      list = list.filter(
        (r) =>
          r.state === 'empty' ||
          r.state === 'failed' ||
          r.state === 'fetching' ||
          (r.modelCount !== null && r.modelCount === 0),
      );
    } else if (filterMode === 'has_models') {
      list = list.filter((r) => r.state === 'success' && r.modelCount > 0);
    }
    const kw = keyword.trim().toLowerCase();
    if (kw) {
      list = list.filter(
        (r) =>
          String(r.id).includes(kw) ||
          String(r.name || '')
            .toLowerCase()
            .includes(kw) ||
          String(r.tag || '')
            .toLowerCase()
            .includes(kw) ||
          String(r.error || '')
            .toLowerCase()
            .includes(kw),
      );
    }
    return list;
  }, [results, filterMode, keyword]);

  const selectAllNoModels = () => {
    setSelectedRowKeys(noModelChannels.map((r) => r.id));
  };

  const handleDeleteSelected = () => {
    if (selectedRowKeys.length === 0) {
      showInfo(t('请先勾选要删除的渠道'));
      return;
    }
    Modal.confirm({
      title: t('确认删除所选渠道？'),
      content: t(
        '即将永久删除已选中的 {{count}} 个渠道，此操作不可逆。',
        { count: selectedRowKeys.length },
      ),
      okButtonProps: { type: 'danger' },
      centered: true,
      onOk: async () => {
        setIsDeleting(true);
        try {
          const res = await API.post('/api/channel/batch', {
            ids: selectedRowKeys,
          });
          const { success, message, data } = res?.data || {};
          if (!success) {
            showError(message || t('删除渠道失败'));
            return;
          }
          const deletedSet = new Set(selectedRowKeys);
          setResults((prev) => prev.filter((r) => !deletedSet.has(r.id)));
          setSelectedRowKeys([]);
          showSuccess(
            t('已成功删除 {{count}} 个无模型/失效渠道', {
              count: data ?? deletedSet.size,
            }),
          );
          if (refresh) {
            await refresh();
          }
        } catch (err) {
          showError(
            err?.response?.data?.message || err?.message || t('删除渠道失败'),
          );
        } finally {
          setIsDeleting(false);
        }
      },
    });
  };

  const columns = [
    {
      title: 'ID',
      dataIndex: 'id',
      width: 80,
      render: (val) => `#${val}`,
    },
    {
      title: t('渠道名称'),
      dataIndex: 'name',
      width: 180,
      render: (val, record) => (
        <div className='flex items-center gap-1'>
          <Text strong ellipsis={{ showTooltip: true }} style={{ maxWidth: 150 }}>
            {val}
          </Text>
          {record.tag ? (
            <Tag size='small' color='light-blue'>
              {record.tag}
            </Tag>
          ) : null}
        </div>
      ),
    },
    {
      title: t('类型'),
      dataIndex: 'type',
      width: 120,
      render: (val) => {
        const opt = typeLabelMap.get(val);
        return opt ? (
          <Tag size='small' color={opt.color || 'grey'}>
            {t(opt.label)}
          </Tag>
        ) : (
          val
        );
      },
    },
    {
      title: t('状态'),
      dataIndex: 'status',
      width: 90,
      render: (val) =>
        val === 1 ? (
          <Tag size='small' color='green'>
            {t('已启用')}
          </Tag>
        ) : (
          <Tag size='small' color='red'>
            {t('已禁用')}
          </Tag>
        ),
    },
    {
      title: t('检测结果'),
      dataIndex: 'state',
      width: 130,
      render: (state, record) => {
        if (state === 'fetching') {
          return (
            <Tag size='small' color='blue'>
              {t('获取中...')}
            </Tag>
          );
        }
        if (state === 'pending') {
          return (
            <Tag size='small' color='grey'>
              {t('等待中')}
            </Tag>
          );
        }
        if (state === 'success') {
          return (
            <Tag size='small' color='green'>
              {t('正常 ({{count}} 个模型)', { count: record.modelCount })}
            </Tag>
          );
        }
        if (state === 'empty') {
          return (
            <Tag size='small' color='orange'>
              {t('无模型 (0)')}
            </Tag>
          );
        }
        return (
          <Tag size='small' color='red'>
            {t('获取失败')}
          </Tag>
        );
      },
    },
    {
      title: t('详情 / 错误原因'),
      dataIndex: 'error',
      render: (err, record) => {
        if (record.state === 'success') {
          const preview = (record.models || []).slice(0, 5).join(', ');
          const more =
            (record.models || []).length > 5
              ? ` ...(+${record.models.length - 5})`
              : '';
          return (
            <Text
              type='tertiary'
              size='small'
              ellipsis={{ showTooltip: (record.models || []).join(', ') }}
              style={{ maxWidth: 320 }}
            >
              {preview + more}
            </Text>
          );
        }
        return (
          <Text
            type='danger'
            size='small'
            ellipsis={{ showTooltip: true }}
            style={{ maxWidth: 320 }}
          >
            {err || '-'}
          </Text>
        );
      },
    },
  ];

  const percent =
    progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <Modal
      visible={showBatchFetchModelsModal}
      title={t('批量获取模型（检测无模型/失效渠道）')}
      onCancel={() => setShowBatchFetchModelsModal(false)}
      width={isMobile ? '100%' : 920}
      centered
      maskClosable={!isFetching && !isDeleting}
      closeOnEsc={!isFetching && !isDeleting}
      footer={
        <div className='flex flex-wrap items-center justify-between gap-2 w-full'>
          <div className='flex items-center gap-2'>
            <Button
              size='small'
              type='tertiary'
              disabled={isFetching || noModelChannels.length === 0}
              onClick={selectAllNoModels}
            >
              {t('全选无模型/失败渠道 ({{count}})', {
                count: noModelChannels.length,
              })}
            </Button>
            {selectedRowKeys.length > 0 && (
              <Button
                size='small'
                type='tertiary'
                disabled={isFetching}
                onClick={() => setSelectedRowKeys([])}
              >
                {t('清空选择')}
              </Button>
            )}
          </div>
          <div className='flex items-center gap-2'>
            <Button
              type='danger'
              disabled={
                isFetching || isDeleting || selectedRowKeys.length === 0
              }
              loading={isDeleting}
              onClick={handleDeleteSelected}
            >
              {t('删除所选渠道 ({{count}})', {
                count: selectedRowKeys.length,
              })}
            </Button>
            <Button
              type='tertiary'
              disabled={isFetching || isDeleting}
              onClick={() => setShowBatchFetchModelsModal(false)}
            >
              {t('关闭')}
            </Button>
          </div>
        </div>
      }
    >
      <div className='flex flex-col gap-3'>
        <Banner
          type='info'
          closeIcon={null}
          description={t(
            '依次向渠道上游请求模型列表，自动筛选出“获取失败”或“返回 0 个模型”的失效渠道并默认勾选，方便一键批量删除。',
          )}
        />

        <div className='flex flex-col md:flex-row items-start md:items-center justify-between gap-2'>
          <Space wrap>
            <Text strong>{t('检测范围')}:</Text>
            <Select
              size='small'
              style={{ width: 200 }}
              value={scope}
              disabled={isFetching}
              onChange={(val) => setScope(val)}
            >
              <Select.Option value='enabled'>
                {t('全部已启用渠道')}
              </Select.Option>
              <Select.Option value='all'>
                {t('全部渠道（含已禁用）')}
              </Select.Option>
              <Select.Option value='current'>
                {t('当前页渠道 ({{count}})', { count: channels.length })}
              </Select.Option>
              <Select.Option
                value='selected'
                disabled={!selectedChannels || selectedChannels.length === 0}
              >
                {t('列表已勾选渠道 ({{count}})', {
                  count: (selectedChannels || []).length,
                })}
              </Select.Option>
            </Select>

            {!isFetching ? (
              <Button type='primary' size='small' onClick={handleStartFetch}>
                {results.length > 0 ? t('重新批量获取') : t('开始批量获取模型')}
              </Button>
            ) : (
              <Button type='danger' size='small' onClick={handleStopFetch}>
                {t('停止检测')}
              </Button>
            )}
          </Space>

          <Space wrap>
            <RadioGroup
              type='button'
              size='small'
              value={filterMode}
              onChange={(e) => {
                setFilterMode(e.target.value);
                setCurrentPage(1);
              }}
            >
              <Radio value='no_models'>
                {t('仅看无模型/失败 ({{count}})', {
                  count: noModelChannels.length,
                })}
              </Radio>
              <Radio value='all'>
                {t('全部 ({{count}})', { count: results.length })}
              </Radio>
              <Radio value='has_models'>
                {t('正常 ({{count}})', { count: hasModelChannels.length })}
              </Radio>
            </RadioGroup>

            <Input
              size='small'
              prefix={<IconSearch size={14} />}
              placeholder={t('搜索渠道名/ID/错误')}
              value={keyword}
              onChange={(val) => {
                setKeyword(val);
                setCurrentPage(1);
              }}
              showClear
              style={{ width: 180 }}
            />
          </Space>
        </div>

        {progress.total > 0 && (
          <div className='flex items-center gap-3'>
            <div className='flex-1'>
              <Progress
                percent={percent}
                showInfo={false}
                size='small'
                stroke={isFetching ? 'var(--semi-color-primary)' : 'var(--semi-color-success)'}
              />
            </div>
            <Text size='small' type='secondary'>
              {progress.completed} / {progress.total} ({percent}%)
            </Text>
          </div>
        )}

        <Table
          size='small'
          rowKey='id'
          columns={columns}
          dataSource={filteredResults}
          scroll={{ x: 'max-content', y: 380 }}
          rowSelection={{
            selectedRowKeys,
            onChange: (keys) => setSelectedRowKeys(keys),
          }}
          pagination={{
            currentPage,
            pageSize: PAGE_SIZE,
            total: filteredResults.length,
            showSizeChanger: false,
            onPageChange: (page) => setCurrentPage(page),
          }}
          empty={
            <Empty
              image={
                <IllustrationNoResult style={{ width: 120, height: 120 }} />
              }
              darkModeImage={
                <IllustrationNoResultDark style={{ width: 120, height: 120 }} />
              }
              description={
                results.length === 0
                  ? t('点击上方「开始批量获取模型」检测渠道是否能正常返回模型')
                  : t('没有符合当前筛选条件的渠道')
              }
              style={{ padding: 20 }}
            />
          }
        />
      </div>
    </Modal>
  );
};

export default BatchFetchModelsModal;

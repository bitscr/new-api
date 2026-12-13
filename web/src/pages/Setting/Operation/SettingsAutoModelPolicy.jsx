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
  Col,
  Form,
  Input,
  Row,
  Select,
  Spin,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import {
  API,
  compareObjects,
  selectFilter,
  showError,
  showSuccess,
  showWarning,
} from '../../../helpers';
import { useTranslation } from 'react-i18next';

const { Text } = Typography;

const AUTO_MODEL_OPTION_KEYS = [
  'AutoModelMaxAttempts',
  'AutoModelCooldownMaxHours',
  'AutoModelCooldownBaseMinutes',
  'AutoModelScoreDecayMinutes',
  'AutoModelScoreRefreshSeconds',
  'AutoModelPenaltyWhitelist',
  'AutoModelPenaltyWhitelistMinutes',
  'AutoModelPermanentKeywords',
  'AutoModelTransientKeywords',
];

// 需要做"至少 1 的整数"校验的键。用白名单而不是"从上面 filter 掉关键词":
// 后者每加一个文本项就要记得补一次排除,漏一个就报错(实测漏过 Transient)。
const AUTO_MODEL_NUMERIC_KEYS = [
  'AutoModelMaxAttempts',
  'AutoModelCooldownMaxHours',
  'AutoModelCooldownBaseMinutes',
  'AutoModelScoreDecayMinutes',
  'AutoModelScoreRefreshSeconds',
  'AutoModelPenaltyWhitelistMinutes',
];

// 数值项的中文名。报错信息里要用人能看懂的名字,否则管理员看到的是一串
// OptionMap key。这里的每一项都必须也在语言包里,漏一个就会显示原文。
const NUMERIC_LABELS = {
  AutoModelMaxAttempts: 'auto 单请求最大尝试次数',
  AutoModelCooldownMaxHours: '普通冷却封顶(小时)',
  AutoModelCooldownBaseMinutes: '普通冷却起始时间(分钟)',
  AutoModelScoreDecayMinutes: '证据衰减窗口(分钟)',
  AutoModelScoreRefreshSeconds: '路由状态页面刷新间隔(秒)',
  AutoModelPenaltyWhitelistMinutes: '白名单惩罚窗口(分钟)',
};

export default function SettingsAutoModelPolicy(props) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [channels, setChannels] = useState();
  const [channelId, setChannelId] = useState();
  const [manualEntry, setManualEntry] = useState(null);
  const [inputs, setInputs] = useState({
    AutoModelMaxAttempts: '4',
    AutoModelCooldownMaxHours: '6',
    AutoModelCooldownBaseMinutes: '15',
    AutoModelScoreDecayMinutes: '360',
    AutoModelScoreRefreshSeconds: '60',
    AutoModelPenaltyWhitelist: '',
    AutoModelPenaltyWhitelistMinutes: '10',
    AutoModelPermanentKeywords: '',
    AutoModelTransientKeywords: '',
  });
  const refForm = useRef();
  const [inputsRow, setInputsRow] = useState(inputs);

  const loadChannels = () => {
    setChannels(undefined);
    API.get('/api/option/auto_model_channel_options')
      .then(({ data }) => setChannels(data.success ? data.data : null))
      .catch(() => setChannels(null));
  };
  useEffect(loadChannels, []);

  const whitelist = useMemo(
    () => JSON.parse(inputs.AutoModelPenaltyWhitelist || '{}'),
    [inputs.AutoModelPenaltyWhitelist],
  );
  const channelOptions = useMemo(
    () =>
      channels?.map(({ id, name, models }) => ({
        value: id,
        label: `#${id} ${name} (${models.length})`,
      })) ?? [],
    [channels],
  );
  const channel = channels?.find((item) => item.id === channelId);
  const modelOptions = useMemo(
    () => channel?.models.map((name) => ({ value: name, label: name })) ?? [],
    [channel],
  );

  const setChannelModels = (id, models) => {
    const next = { ...whitelist };
    if (models.length) next[id] = [...new Set(models)].sort();
    else delete next[id];
    setInputs({
      ...inputs,
      AutoModelPenaltyWhitelist: Object.keys(next).length
        ? JSON.stringify(next)
        : '',
    });
  };

  const addManualEntry = () => {
    const pair = manualEntry.trim().match(/^#?([1-9]\d*)\s*[:/]\s*(.+)$/);
    if (!pair) return showError(t('请输入有效的“渠道ID:模型名”'));
    const [, id, name] = pair;
    setChannelModels(id, [...(whitelist[id] || []), name]);
    setManualEntry('');
  };

  const onSubmit = () => {
    const updateArray = compareObjects(inputs, inputsRow);
    if (!updateArray.length) return showWarning(t('你似乎并没有修改什么'));

    // 只有数值项才做"至少 1 的整数"校验:两张关键词表是自由文本,
    // Number('模型不可用') === NaN,漏排除它们就会在改任何数值时报
    // "AutoModelTransientKeywords 必须是大于等于 1 的整数"。
    for (const key of AUTO_MODEL_NUMERIC_KEYS) {
      const raw = String(inputs[key] ?? '').trim();
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1) {
        // 曾经这里是 t(`${key} 必须是大于等于 1 的整数`),模板串永远对不上语言包,
        // 英文界面会直接显示中文。用人能看懂的名字,整句走语言包。
        return showError(
          t('{{name}} 必须是大于等于 1 的整数', {
            name: t(NUMERIC_LABELS[key] || key),
          }),
        );
      }
    }

    const requestQueue = updateArray.map((item) => {
      return API.put('/api/option/', {
        key: item.key,
        value: String(inputs[item.key] ?? ''),
      });
    });
    setLoading(true);
    Promise.all(requestQueue)
      .then((res) => {
        // 后端校验失败返回的是 HTTP 200 + success:false,不是 HTTP 错误。
        // 只看 res.includes(undefined) 会把"关键词被拒绝"显示成"保存成功",
        // 管理员以为配好了,实际判据没生效——必须读出 body 里的 success。
        const rejected = res.find(
          (item) => !item || !item.data || item.data.success === false,
        );
        if (rejected) {
          const message =
            rejected && rejected.data && rejected.data.message
              ? rejected.data.message
              : t('保存失败，请重试');
          return showError(message);
        }
        // 后端允许保存"不合逻辑"的组合,但会在成功响应里附带建议值
        // (如"保存成功,但建议封顶值为 6")。这类提示不能当成失败,也不能吞掉——
        // 直接显示后端给的整句,用户就知道值已保存、只是建议改。
        const advised = res.find(
          (item) =>
            item &&
            item.data &&
            typeof item.data.message === 'string' &&
            item.data.message,
        );
        if (advised) {
          showWarning(advised.data.message);
        } else {
          showSuccess(t('保存成功'));
        }
        props.refresh();
      })
      .catch(() => {
        showError(t('保存失败，请重试'));
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    const currentInputs = {};
    for (const key of AUTO_MODEL_OPTION_KEYS) {
      const fromApi = props.options ? props.options[key] : undefined;
      if (fromApi === undefined) {
        currentInputs[key] = inputs[key];
        continue;
      }
      currentInputs[key] = String(fromApi);
    }
    setInputs(currentInputs);
    setInputsRow(structuredClone(currentInputs));
    if (refForm.current) refForm.current.setValues(currentInputs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.options]);

  return (
    <Spin spinning={loading}>
      <Form
        values={inputs}
        getFormApi={(formAPI) => (refForm.current = formAPI)}
        style={{ marginBottom: 15 }}
      >
        <Form.Section text={t('auto 路由失败判据与时长')}>
          <Banner
            type='info'
            description={t(
              '白名单仅使用固定冷却。其他模型命中确定性失败关键词时会从对应渠道删除，渠道被删空时自动禁用。其余失败按普通冷却阶梯处理。',
            )}
            style={{ marginBottom: 16 }}
          />
          <Row gutter={16}>
            <Col xs={24} sm={12} md={8} lg={8} xl={8}>
              <Form.InputNumber
                field={'AutoModelMaxAttempts'}
                label={t('auto 单请求最大尝试次数')}
                min={1}
                extraText={t('含首次,默认 4;命名模型的重试次数不受此值影响')}
                onChange={(value) =>
                  setInputs({ ...inputs, AutoModelMaxAttempts: String(value) })
                }
              />
            </Col>
            <Col xs={24} sm={12} md={8} lg={8} xl={8}>
              <Form.InputNumber
                field={'AutoModelCooldownBaseMinutes'}
                label={t('普通冷却起始时间(分钟)')}
                min={1}
                extraText={t(
                  '默认 15。普通(抖动)失败的冷却阶梯从这里起步,每犯一次在上一次的基础上翻倍;某次翻倍超出封顶时,以封顶为准。',
                )}
                onChange={(value) =>
                  setInputs({
                    ...inputs,
                    AutoModelCooldownBaseMinutes: String(value),
                  })
                }
              />
            </Col>
            <Col xs={24} sm={12} md={8} lg={8} xl={8}>
              <Form.InputNumber
                field={'AutoModelCooldownMaxHours'}
                label={t('普通冷却封顶(小时)')}
                min={1}
                extraText={t(
                  '默认 6。普通(抖动)失败的冷却阶梯从「普通冷却起始时间」起步、每犯一次翻倍,翻倍超出封顶时以封顶为准。这里改的就是封顶。抬得太低会让反复出错的组合很快解冻、又回候选池;太高则会长期放弃一条只是暂时抖动的渠道。',
                )}
                onChange={(value) =>
                  setInputs({
                    ...inputs,
                    AutoModelCooldownMaxHours: String(value),
                  })
                }
              />
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={8} lg={8} xl={8}>
              <Form.InputNumber
                field={'AutoModelScoreDecayMinutes'}
                label={t('证据衰减窗口(分钟)')}
                min={16}
                extraText={t(
                  '默认 360,与"普通冷却封顶"联动(封顶 6 小时 = 360 分钟)。含义:成功/失败计数和两类延迟样本按本窗口线性衰减;冷却到期时证据仍保留衰减余量,惩罚不会提前归零。延迟数值本身不随空闲下降,证据陈旧时按未知处理。两条硬性关系:①必须大于冷却第二档(30 分钟),否则第 2 次失败解冻时证据已基本归零、惩罚作废;②不能小于封顶,否则最高几档解冻时证据已经失效,冷却只剩"等时间"。改封顶会自动同步本值;一旦你单独填过,就以你填的为准。',
                )}
                onChange={(value) =>
                  setInputs({
                    ...inputs,
                    AutoModelScoreDecayMinutes: String(value),
                  })
                }
              />
            </Col>
            <Col xs={24} sm={12} md={8} lg={8} xl={8}>
              <Form.InputNumber
                field={'AutoModelScoreRefreshSeconds'}
                label={t('路由状态页面刷新间隔(秒)')}
                min={1}
                extraText={t(
                  '默认 60。「auto 路由状态」页面按此间隔自动刷新,登录用户顶部栏「路由状态」入口进入后生效。',
                )}
                onChange={(value) =>
                  setInputs({
                    ...inputs,
                    AutoModelScoreRefreshSeconds: String(value),
                  })
                }
              />
            </Col>
          </Row>
          <Row gutter={16} style={{ marginTop: 8 }}>
            <Col xs={24} lg={16}>
              <Form.Slot label={t('渠道模型惩罚豁免白名单')}>
                <div className='flex flex-col gap-2'>
                  <div className='flex items-center gap-2'>
                    {manualEntry !== null ? (
                      <>
                        <Input
                          autoFocus
                          value={manualEntry}
                          placeholder={t('渠道ID:模型名，例如 18:atlas-chat')}
                          onChange={setManualEntry}
                          onEnterPress={(event) => {
                            event.preventDefault();
                            addManualEntry();
                          }}
                        />
                        <Button onClick={addManualEntry}>{t('添加')}</Button>
                      </>
                    ) : channels === null ? (
                      <div className='flex flex-1 items-center gap-2'>
                        <Text type='danger'>{t('渠道列表加载失败')}</Text>
                        <Button onClick={loadChannels}>{t('重试')}</Button>
                      </div>
                    ) : (
                      <div className='grid min-w-0 flex-1 gap-2 lg:grid-cols-[2fr_3fr]'>
                        <Select
                          aria-label={t('选择渠道')}
                          className='w-full min-w-0'
                          value={channelId}
                          optionList={channelOptions}
                          filter={selectFilter}
                          loading={!channels}
                          disabled={!channelOptions.length}
                          placeholder={
                            !channels
                              ? t('加载中...')
                              : channelOptions.length
                                ? t('选择渠道')
                                : t('暂无渠道')
                          }
                          onChange={setChannelId}
                        />
                        <Select
                          key={channelId}
                          aria-label={t('选择模型')}
                          className='w-full min-w-0'
                          multiple
                          showClear
                          filter={selectFilter}
                          searchPosition='dropdown'
                          searchPlaceholder={t('搜索模型')}
                          maxTagCount={1}
                          expandRestTagsOnClick={false}
                          disabled={!modelOptions.length}
                          placeholder={
                            !channel
                              ? t('请先选择渠道')
                              : modelOptions.length
                                ? t('选择模型（可多选）')
                                : t('该渠道暂无模型')
                          }
                          emptyContent={t('未找到匹配的模型')}
                          value={whitelist[channelId] || []}
                          optionList={modelOptions}
                          onChange={(models) =>
                            setChannelModels(channelId, models)
                          }
                        />
                      </div>
                    )}
                    <Button
                      theme='borderless'
                      size='small'
                      onClick={() =>
                        setManualEntry(manualEntry === null ? '' : null)
                      }
                    >
                      {manualEntry === null ? t('手动输入') : t('取消')}
                    </Button>
                  </div>
                  {Object.entries(whitelist).map(([id, models]) => {
                    const name = channels?.find(
                      (item) => item.id === Number(id),
                    )?.name;
                    return (
                      <div
                        key={id}
                        className='flex flex-wrap items-center gap-1'
                      >
                        <span
                          className='max-w-[12rem] truncate mr-1 text-xs font-medium'
                          title={name}
                        >
                          #{id} {name}
                        </span>
                        {models.map((model) => (
                          <Tag
                            key={model}
                            color='blue'
                            closable
                            onClose={() =>
                              setChannelModels(
                                id,
                                models.filter((item) => item !== model),
                              )
                            }
                          >
                            <span className='truncate' title={model}>
                              {model}
                            </span>
                          </Tag>
                        ))}
                      </div>
                    );
                  })}
                  <Text type='tertiary' size='small'>
                    {t(
                      '仅对所选渠道下的模型生效。模型照常参与评分，不会被自动删除，冷却时间也不会翻倍。',
                    )}
                  </Text>
                </div>
              </Form.Slot>
            </Col>
            <Col xs={24} lg={8}>
              <Form.InputNumber
                field='AutoModelPenaltyWhitelistMinutes'
                label={t('白名单惩罚窗口(分钟)')}
                min={1}
                suffix={t('分钟')}
                extraText={t(
                  '每次报错都重新计时，默认冷却 10 分钟，到期自动回到路由池。',
                )}
                onChange={(value) =>
                  setInputs({
                    ...inputs,
                    AutoModelPenaltyWhitelistMinutes: String(value),
                  })
                }
              />
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} sm={16}>
              <Form.TextArea
                field={'AutoModelPermanentKeywords'}
                label={t('确定性失败关键词(自动删除判据)')}
                placeholder={t(
                  '一行一个,不区分大小写;中文文案、英文词语、状态码都可以',
                )}
                extraText={t(
                  '在错误正文、错误码和错误类型中匹配关键词，不区分大小写。白名单模型不会被删除，上下文超长也不会触发删除。',
                )}
                autosize={{ minRows: 8, maxRows: 16 }}
                onChange={(value) =>
                  setInputs({ ...inputs, AutoModelPermanentKeywords: value })
                }
              />
              <Text type='tertiary'>
                {t(
                  '三种写法都支持:中文文案(模型不可用)、英文词语(model not found)、状态码(status code 524)。判据只以这里保存的值为准,源码不内置任何条目。',
                )}
              </Text>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} sm={16}>
              <Form.TextArea
                field={'AutoModelTransientKeywords'}
                label={t('普通冷却关键词(强制降级为抖动失败)')}
                placeholder={t(
                  '一行一个,不区分大小写;中文文案、英文词语、状态码都可以',
                )}
                extraText={t(
                  '优先于确定性失败关键词。命中时不删除模型，白名单使用固定冷却，其他模型使用普通冷却阶梯。',
                )}
                autosize={{ minRows: 6, maxRows: 14 }}
                onChange={(value) =>
                  setInputs({ ...inputs, AutoModelTransientKeywords: value })
                }
              />
              <Text
                type='tertiary'
                size='small'
                style={{ display: 'block', marginTop: 4 }}
              >
                {t(
                  '上游网关类故障(如 520/524)不再由后端状态码内置判定;若想让某个失败只走普通冷却,把它的文案写在这里即可。',
                )}
              </Text>
            </Col>
          </Row>
          <Row style={{ marginTop: 12 }}>
            <Button size='default' onClick={onSubmit}>
              {t('保存 auto 判据设置')}
            </Button>
          </Row>
        </Form.Section>
      </Form>
    </Spin>
  );
}

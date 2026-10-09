/**
 * 系统安装页面
 * 用于引导用户完成系统初始化
 */

import React, { useState, useEffect } from "react";
import { Card, Form, Input, Button, Steps, Alert, Spin, Descriptions, Tag, message } from "antd";
import {
    CheckCircleOutlined,
    CloseCircleOutlined,
    DatabaseOutlined,
    ApiOutlined,
    UserOutlined,
    SettingOutlined,
    CloudServerOutlined,
    LoadingOutlined,
} from "@ant-design/icons";
import { setupApi } from "../../apis/setup";

const { Step } = Steps;
const { TextArea } = Input;

const SetupPage = () => {
    const [loading, setLoading] = useState(true);
    const [initializing, setInitializing] = useState(false);
    const [status, setStatus] = useState(null);
    // 初始化响应里的子应用(Builtin_Subapp)best-effort onboard 结果——
    // 后端 setup.service.ts 的 onboardBuiltinSubapps() 早就在返回体里带了
    // 这个字段(design.md 决策 8),这里之前一直被忽略,用户走完向导看不到
    // partner-service/marketing-service 有没有装上
    const [onboardResult, setOnboardResult] = useState(null);
    // 'idle'(未提交) -> 'syncing'(initialize 请求已发出,子应用同步正在进行,
    // 后端是同步跑完 onboardBuiltinSubapps() 才返回响应,这里的 syncing
    // 态覆盖的是"请求发出到响应回来"这段真实的等待区间,不是虚构的进度条)
    // -> 'done'(响应已回来,结果已填入 onboardResult)
    const [onboardPhase, setOnboardPhase] = useState("idle");
    const [form] = Form.useForm();

    // 获取系统状态
    const fetchStatus = async () => {
        try {
            setLoading(true);
            const response = await setupApi.getStatus();
            if (response.success && response.data) {
                setStatus(response.data);
            } else {
                message.error(response.msg || "获取系统状态失败");
            }
        } catch (error) {
            console.error("获取系统状态失败:", error);
            message.error("获取系统状态失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchStatus();
    }, []);

    // 初始化系统
    const handleInitialize = async (values) => {
        try {
            setInitializing(true);
            // 数据库初始化 + 管理员创建 + 子应用同步这三步在后端是同一个请求
            // 里顺序执行完的(setup.service.ts: initializeSystem() 内部事务
            // 提交后紧接着调用 onboardBuiltinSubapps(),没有独立的后台任务或
            // 轮询接口)。这里把"提交"到"拿到响应"这段真实存在的等待时间,
            // 界面上归为"同步子应用"这一步,而不是虚构一个不存在的进度条
            setOnboardPhase("syncing");
            const response = await setupApi.initialize(values);
            if (response.success) {
                message.success("系统初始化成功！");
                setOnboardResult(response.data?.builtinSubapps || null);
                setOnboardPhase("done");
                // 重新获取状态
                await fetchStatus();
                // 延迟跳转到登录页面
                setTimeout(() => {
                    window.location.hash = '/';
                    // 刷新页面以确保应用重新检查初始化状态
                    window.location.reload();
                }, 4000);
            } else {
                message.error(response.msg || "系统初始化失败");
                setOnboardPhase("idle");
            }
        } catch (error) {
            console.error("系统初始化失败:", error);
            message.error("系统初始化失败");
            setOnboardPhase("idle");
        } finally {
            setInitializing(false);
        }
    };

    if (loading) {
        return (
            <div style={{ textAlign: "center", padding: "100px 0" }}>
                <Spin size="large" tip="正在检查系统状态..." />
            </div>
        );
    }

    const isInitialized = status?.isInitialized;
    const dbConnected = status?.databaseStatus?.connected;
    const apiStatus = status?.apiStatus?.status;

    return (
        <div style={{ padding: "24px", maxWidth: "1200px", margin: "0 auto" }}>
            <Card title={<h2>系统安装向导</h2>} style={{ marginBottom: "24px" }}>
                <Steps
                    current={
                        onboardPhase === "syncing"
                            ? 3
                            : isInitialized
                              ? 4
                              : dbConnected
                                ? 1
                                : 0
                    }
                    style={{ marginBottom: "32px" }}
                >
                    <Step title="检查环境" icon={<ApiOutlined />} />
                    <Step title="初始化数据库" icon={<DatabaseOutlined />} />
                    <Step title="设置管理员" icon={<UserOutlined />} />
                    <Step
                        title="同步子应用"
                        icon={onboardPhase === "syncing" ? <LoadingOutlined /> : <CloudServerOutlined />}
                    />
                    <Step title="完成" icon={<CheckCircleOutlined />} />
                </Steps>

                {/* "同步子应用"这一步的过程态:请求已发出,响应还没回来。
                    不是虚构的分步进度条——真实状态就是"正在等待这一个请求" */}
                {onboardPhase === "syncing" && (
                    <Alert
                        message="正在同步子应用"
                        description="正在为 partner-service / marketing-service 拉取声明并触发安装，请稍候……这一步完成后系统初始化即告完成。"
                        type="info"
                        showIcon
                        icon={<LoadingOutlined />}
                        style={{ marginBottom: "24px" }}
                    />
                )}

                {/* 系统状态展示 */}
                <Card title="系统状态" style={{ marginBottom: "24px" }}>
                    <Descriptions column={2} bordered>
                        <Descriptions.Item label="初始化状态">
                            {isInitialized ? (
                                <Tag color="success" icon={<CheckCircleOutlined />}>
                                    已初始化
                                </Tag>
                            ) : (
                                <Tag color="warning" icon={<CloseCircleOutlined />}>
                                    未初始化
                                </Tag>
                            )}
                        </Descriptions.Item>
                        <Descriptions.Item label="数据库连接">
                            {dbConnected ? (
                                <Tag color="success" icon={<CheckCircleOutlined />}>
                                    已连接
                                </Tag>
                            ) : (
                                <Tag color="error" icon={<CloseCircleOutlined />}>
                                    未连接
                                    {status?.databaseStatus?.error && (
                                        <span style={{ marginLeft: "8px", fontSize: "12px" }}>
                                            ({status.databaseStatus.error})
                                        </span>
                                    )}
                                </Tag>
                            )}
                        </Descriptions.Item>
                        <Descriptions.Item label="API服务器">
                            <Tag color="success" icon={<CheckCircleOutlined />}>
                                {apiStatus === "ok" ? "运行中" : apiStatus}
                            </Tag>
                        </Descriptions.Item>
                        <Descriptions.Item label="应用版本">
                            {status?.appVersion || "未知"}
                        </Descriptions.Item>
                        {status?.systemInfo && (
                            <>
                                <Descriptions.Item label="数据库版本">
                                    {status.systemInfo.schemaVersion || "未知"}
                                </Descriptions.Item>
                                <Descriptions.Item label="种子数据版本">
                                    {status.systemInfo.seedVersion || "未知"}
                                </Descriptions.Item>
                                <Descriptions.Item label="环境">
                                    {status.systemInfo.environment || "未知"}
                                </Descriptions.Item>
                                {status.systemInfo.initializedAt && (
                                    <Descriptions.Item label="初始化时间">
                                        {new Date(status.systemInfo.initializedAt).toLocaleString()}
                                    </Descriptions.Item>
                                )}
                            </>
                        )}
                    </Descriptions>
                </Card>

                {/* 如果已初始化，显示成功信息 */}
                {isInitialized && (
                    <Alert
                        message="系统已初始化"
                        description="系统已经完成初始化，您可以正常使用系统了。"
                        type="success"
                        showIcon
                        style={{ marginBottom: "24px" }}
                    />
                )}

                {/* 子应用(Builtin_Subapp)安装结果:best-effort,失败不代表安装向导
                    本身失败(design.md 决策8)——这里只是把结果如实展示给用户,
                    失败项不需要用户在这个页面上重试,60s reconcile loop 会自动重试,
                    或去"服务状态"页手动重装(installStatus=failed 时可用) */}
                {onboardResult && onboardResult.length > 0 && (
                    <Card
                        title={
                            <span>
                                <CloudServerOutlined style={{ marginRight: 8 }} />
                                子应用安装结果
                            </span>
                        }
                        style={{ marginBottom: "24px" }}
                    >
                        <Alert
                            message="以下为随平台代码交付的子应用(partner-service/marketing-service)的自动接入结果"
                            description="失败不影响本次系统初始化成功。失败项会在平台后台每 60 秒自动重试，也可以在「服务状态」页手动重装。"
                            type="info"
                            showIcon
                            style={{ marginBottom: "16px" }}
                        />
                        <Descriptions column={2} bordered size="small">
                            {onboardResult.map((item) => (
                                <Descriptions.Item key={item.key} label={item.key}>
                                    {item.status === "ok" ? (
                                        <Tag color="success" icon={<CheckCircleOutlined />}>
                                            已接入
                                        </Tag>
                                    ) : (
                                        <Tag color="warning" icon={<CloseCircleOutlined />}>
                                            暂未接入
                                            {item.reason && (
                                                <span style={{ marginLeft: "8px", fontSize: "12px" }}>
                                                    ({item.reason})
                                                </span>
                                            )}
                                        </Tag>
                                    )}
                                </Descriptions.Item>
                            ))}
                        </Descriptions>
                    </Card>
                )}

                {/* 如果未初始化，显示初始化表单。syncing 阶段响应还没回来但
                    表单已经提交,不应该再展示一份仍可交互的表单——上面的
                    "正在同步子应用" Alert 已经在说明当前状态 */}
                {!isInitialized && onboardPhase !== "syncing" && (
                    <Card title="系统初始化" style={{ marginBottom: "24px" }}>
                        {!dbConnected && (
                            <Alert
                                message="数据库连接失败"
                                description={
                                    status?.databaseStatus?.error ||
                                    "请检查数据库配置是否正确，确保数据库服务正在运行。"
                                }
                                type="error"
                                showIcon
                                style={{ marginBottom: "24px" }}
                            />
                        )}

                        {dbConnected && apiStatus !== "ok" && (
                            <Alert
                                message="暂时无法确认安装状态"
                                description="平台状态查询失败，请重试后再初始化。"
                                type="error"
                                showIcon
                                action={<Button onClick={fetchStatus}>重试</Button>}
                            />
                        )}
                        {dbConnected && apiStatus === "ok" && (
                            <>
                                <Alert
                                    message="准备初始化系统"
                                    description="请填写以下信息完成系统初始化。初始化过程包括：1. 初始化数据库结构 2. 创建管理员账户 3. 设置系统信息"
                                    type="info"
                                    showIcon
                                    style={{ marginBottom: "24px" }}
                                />

                                <Form
                                    form={form}
                                    layout="vertical"
                                    onFinish={handleInitialize}
                                    initialValues={{
                                        account: "admin",
                                        fullName: "系统管理员",
                                    }}
                                >
                                    <Form.Item
                                        label="管理员账号"
                                        name="account"
                                        rules={[
                                            { required: true, message: "请输入管理员账号" },
                                            { min: 5, message: "账号至少5个字符" },
                                            { max: 20, message: "账号最多20个字符" },
                                        ]}
                                    >
                                        <Input prefix={<UserOutlined />} placeholder="请输入管理员账号" />
                                    </Form.Item>

                                    <Form.Item
                                        label="管理员密码"
                                        name="password"
                                        rules={[
                                            { required: true, message: "请输入管理员密码" },
                                            { min: 6, message: "密码至少6个字符" },
                                        ]}
                                    >
                                        <Input.Password prefix={<SettingOutlined />} placeholder="请输入管理员密码" />
                                    </Form.Item>

                                    <Form.Item label="管理员姓名" name="fullName">
                                        <Input placeholder="请输入管理员姓名（可选）" />
                                    </Form.Item>

                                    <Form.Item
                                        label="管理员邮箱"
                                        name="email"
                                        rules={[{ type: "email", message: "请输入正确的邮箱地址" }]}
                                    >
                                        <Input placeholder="请输入管理员邮箱（可选）" />
                                    </Form.Item>

                                    <Form.Item label="管理员手机号" name="phoneNum">
                                        <Input placeholder="请输入管理员手机号（可选）" />
                                    </Form.Item>

                                    <Form.Item label="站点名称" name="siteName">
                                        <Input placeholder="请输入站点名称（可选）" />
                                    </Form.Item>

                                    <Form.Item label="站点描述" name="siteDescription">
                                        <TextArea rows={3} placeholder="请输入站点描述（可选）" />
                                    </Form.Item>

                                    <Form.Item>
                                        <Button
                                            type="primary"
                                            htmlType="submit"
                                            loading={initializing}
                                            size="large"
                                            block
                                        >
                                            {initializing ? "正在初始化..." : "开始初始化"}
                                        </Button>
                                    </Form.Item>
                                </Form>
                            </>
                        )}
                    </Card>
                )}
            </Card>
        </div>
    );
};

export default SetupPage;

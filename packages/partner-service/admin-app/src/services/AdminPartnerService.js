import { request } from "../lib/request";

/**
 * 管理后台 - 合伙人管理 Service。照抄自 optimus-ui 的
 * services/AdminPartnerService.js,URL 原样保留——这些接口迁移后
 * 管理端请求统一经 Gateway Admin Plane：/admin/partner/*。
 */
class AdminPartnerService {
    async getDashboard() {
        return request({ type: "get", url: "/admin/partner/dashboard" });
    }

    async list(params) {
        return request({ type: "get", url: "/admin/partner/partners", data: params });
    }

    async getDetail(partnerId) {
        return request({ type: "get", url: `/admin/partner/partners/${partnerId}` });
    }

    async getTeam(partnerId, params) {
        return request({ type: "get", url: `/admin/partner/partners/${partnerId}/team`, data: params });
    }

    async getPoints(partnerId, params) {
        return request({ type: "get", url: `/admin/partner/partners/${partnerId}/points`, data: params });
    }

    async getChannels(partnerId) {
        return request({ type: "get", url: `/admin/partner/partners/${partnerId}/channels` });
    }

    async freeze(partnerId, reason) {
        return request({ type: "put", url: `/admin/partner/partners/${partnerId}/freeze`, data: { reason } });
    }

    async unfreeze(partnerId) {
        return request({ type: "put", url: `/admin/partner/partners/${partnerId}/unfreeze` });
    }

    async correctUplink(partnerId, newUplinkPartnerId) {
        return request({
            type: "post",
            url: `/admin/partner/partners/${partnerId}/correct-uplink`,
            data: { newUplinkPartnerId },
        });
    }

    async updateRemark(partnerId, remark) {
        return request({ type: "put", url: `/admin/partner/partners/${partnerId}/remark`, data: { remark } });
    }

    async refreshCache() {
        return request({ type: "post", url: "/admin/partner/cache/refresh" });
    }

    async clearAllData(data) {
        return request({ type: "delete", url: "/admin/partner/partners/clear-all-data", data });
    }

    async getTaskLogs(partnerId, page, pageSize) {
        return request({
            type: "get",
            url: `/admin/partner/partners/${partnerId}/task-logs`,
            data: { page, pageSize },
        });
    }

    async analyzeInviteTasks(partnerId) {
        return request({ type: "get", url: `/admin/partner/partners/${partnerId}/analyze-invite-tasks` });
    }

    async fixInviteTasks(partnerId) {
        return request({ type: "post", url: `/admin/partner/partners/${partnerId}/fix-invite-tasks` });
    }
}

const adminPartnerService = new AdminPartnerService();
export default adminPartnerService;

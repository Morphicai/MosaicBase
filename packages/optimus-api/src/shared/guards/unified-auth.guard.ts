import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { sanitizeLogUrl } from '../libs/log4js/log-sanitize';
import * as crypto from 'crypto';
import { pathToRegexp } from 'path-to-regexp';

import { AuthMode } from '../enums/auth-mode.enum';
import { AUTH_MODE_KEY } from '../decorators/auth-mode.decorator';
import { ALLOW_ANONYMOUS } from '../decorators/allow-anonymous.decorator';
import { ALLOW_NO_PERM, PERM_CODE_KEY, PERM_RESOURCE_KEY } from '../decorators/perm.decorator';
import { matches } from '@mosaic-base/permission';
import { SUPER_ADMIN_KEY } from '../decorators/super-admin.decorator';
import { CHECK_POLICIES_KEY } from '../decorators/use-ability.decorator';
import { UserType } from '../enums/user.enum';
import { UserService } from '../../system/user/user.service';
import { AuthService } from '../../system/auth/auth.service';
import { CaslAbilityFactory } from '../casl/casl-ability.factory';
import { ClientUserService } from '../../business/client-user/client-user.service';
import { ServiceTokenService } from '../../system/auth/service-token.service';
import { REQUIRED_GRANT_KEY } from '../decorators/require-grant.decorator';
import { ANONYMOUS_MODE_KEY, AnonymousMode } from '../decorators/route-classification.decorator';
import { allowsClientResource, CLIENT_RESOURCE_POLICY_KEY, ClientResourcePolicy } from '../decorators/client-resource-policy.decorator';
import { ADMIN_SESSION_ACTION, AdminSessionAction } from '../decorators/admin-session.decorator';

/**
 * 统一认证守卫
 * 支持四种认证模式：
 * 1. ADMIN - 管理员模式（JWT + 角色 + 细粒度权限）
 * 2. CLIENT_USER - 客户端用户模式（签名认证）
 * 3. ANONYMOUS - 匿名模式（无需认证）
 * 4. SERVICE - 服务身份模式（只认 service token；能做什么由 @RequireGrant 决定）
 */
@Injectable()
export class UnifiedAuthGuard implements CanActivate {
  private readonly logger = new Logger(UnifiedAuthGuard.name);

  constructor(
    private reflector: Reflector,
    private jwtService: JwtService,
    private configService: ConfigService,
    private userService: UserService,
    private authService: AuthService,
    private caslAbilityFactory: CaslAbilityFactory,
    private clientUserService: ClientUserService,
    private serviceTokenService: ServiceTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    
    // 获取认证模式，默认为管理员模式
    const authMode = this.reflector.getAllAndOverride<AuthMode>(AUTH_MODE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]) || AuthMode.ADMIN;

    // 匿名必须带来源语义；不再用一个 boolean 同时代表公网匿名和内部匿名。
    const allowAnonymous = this.reflector.getAllAndOverride<AnonymousMode | boolean>(
      ALLOW_ANONYMOUS,
      [context.getHandler(), context.getClass()],
    );
    const anonymousMode = this.reflector.getAllAndOverride<AnonymousMode>(ANONYMOUS_MODE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]) || (allowAnonymous === true ? 'external' : undefined);

    if (allowAnonymous) {
      this.assertAnonymousSource(request, anonymousMode || 'external');
      return true;
    }

    // 根据认证模式执行不同的认证逻辑
    switch (authMode) {
      case AuthMode.ANONYMOUS:
        return this.handleAnonymousMode(request, context, anonymousMode || 'external');
      
      case AuthMode.CLIENT_USER:
        return this.handleClientUserMode(request, context);

      case AuthMode.SERVICE:
        return this.handleServiceMode(request, context);
      
      case AuthMode.ADMIN:
      default:
        return this.handleAdminMode(request, context);
    }
  }

  private assertAnonymousSource(request: Request, mode: AnonymousMode): void {
    const gatewayContext = verifyGatewayContext(request.headers as Record<string, string | string[] | undefined>, {
      plane: mode === 'internal' ? 'internal' : undefined,
    });
    const hasGatewayMarker = request.headers['x-optimus-gateway'] === '1';
    if (hasGatewayMarker && !gatewayContext) {
      throw new UnauthorizedException('无效的 Gateway context');
    }
    if (mode === 'internal') {
      if (gatewayContext) return;
      const shared = process.env.OPTIMUS_INTERNAL_CALL_SECRET;
      const supplied = request.headers['x-optimus-internal-secret'];
      const loopback = process.env.NODE_ENV !== 'production' && isLoopback(request.ip);
      if (shared && supplied === shared || loopback) return;
      throw new ForbiddenException('内部匿名接口仅允许平台内部调用');
    }
    if (gatewayContext && !['page', 'publicApi'].includes(gatewayContext.plane)) {
      throw new ForbiddenException('该匿名接口不属于当前 Gateway Plane');
    }
  }

  /**
   * 处理匿名模式
   */
  private async handleAnonymousMode(
    request: Request,
    context: ExecutionContext,
    mode: AnonymousMode,
  ): Promise<boolean> {
    this.logger.debug('Using anonymous mode');
    this.assertAnonymousSource(request, mode);
    return true;
  }

  /**
   * 处理客户端用户模式
   */
  private async handleClientUserMode(
    request: Request,
    context: ExecutionContext,
  ): Promise<boolean> {
    this.logger.debug('Using client user JWT mode');
    
    // 优先从 Authorization header 获取 token
    let token = this.extractTokenFromHeader(request);
    
    // 如果 header 中没有，从 cookie 中获取
    if (!token) {
      token = request.cookies?.clientAccessToken;
    }

    if (!token) {
      throw new UnauthorizedException('Client user token not found');
    }

    // 验证 JWT token
    const userDetails = await this.clientUserService.verifyTokenDetails(token);
    const user = userDetails?.user;
    
    if (!user) {
      throw new UnauthorizedException('Invalid client user token');
    }

    const resourcePolicy = this.reflector.getAllAndOverride<ClientResourcePolicy>(CLIENT_RESOURCE_POLICY_KEY, [
      context.getHandler(), context.getClass(),
    ]);
    if (!resourcePolicy) throw new ForbiddenException('Client resource policy is missing');
    if (!allowsClientResource(userDetails, resourcePolicy)) throw new ForbiddenException('Client session does not satisfy resource policy');

    // 将用户信息附加到请求
    (request as any).clientUser = {
      userId: user.userId,
      username: user.username,
      userSource: 'CLIENT',
      user: user, // 完整用户信息
      sessionId: userDetails?.sid,
      realm: userDetails?.realm,
      identityDomainId: userDetails?.identityDomainId,
      identityDomainKey: userDetails?.identityDomainKey,
      connectionId: userDetails?.connectionId,
      authMethod: userDetails?.authMethod,
      authStrength: userDetails?.authStrength,
      authenticatedAt: userDetails?.authenticatedAt,
      audience: userDetails?.audience,
    };
    
    return true;
  }

  /**
   * 处理服务身份模式：只认 service token。
   *
   * 这里只做"认得出是哪个服务"，**不查授权**——授权是
   * `@RequireGrant` + `ServiceGrantGuard` 的事，且那一步会重新从服务目录
   * 现读 grants。两个守卫各自独立验一遍 token 是有意的：ServiceGrantGuard
   * 也被直连场景使用（绕过网关的服务间内调），它不能假设有谁先认过。
   * HS256 校验是微秒级的，重复的代价远小于任一侧假设对方做过而留下的授权真空。
   *
   * 认不出来一律 401 而不是 403：这里的问题是"你是谁"没答上来，
   * 而不是"你不能做"。缺 grant 才是 403，由 ServiceGrantGuard 抛。
   */
  private async handleServiceMode(
    request: Request,
    context: ExecutionContext,
  ): Promise<boolean> {
    this.logger.debug('Using service identity mode');

    // 没声明 grant 的服务接口一律拒绝，与"未标注权限的 admin 接口"同一个立场：
    // 只挂 @ServiceAuth() 就等于"任何登记过的服务都能调"，而漏挂 @RequireGrant
    // 从外部看不出来。宁可上线即报错，也不要留一个静默敞开的口子
    const requiredGrant = this.reflector.getAllAndOverride<string>(
      REQUIRED_GRANT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredGrant) {
      this.logger.error(
        `服务接口缺 @RequireGrant 声明，已拒绝: ${request.method} ${sanitizeLogUrl(request.originalUrl)}`,
      );
      throw new ForbiddenException('此接口未声明所需的服务能力，拒绝访问');
    }

    const token = this.extractTokenFromHeader(request);
    if (!token) {
      throw new UnauthorizedException('Service token not found');
    }

    const audience = typeof request.headers['x-optimus-audience'] === 'string'
      ? request.headers['x-optimus-audience']
      : undefined;
    const payload = this.serviceTokenService.verify(token, audience);
    if (!payload) {
      // 不区分"签名不对"/"过期"/"这是个用户 token"——对调用方是同一件事，
      // 区分开只是给探测者提供信息
      throw new UnauthorizedException('Invalid service token');
    }

    (request as any).serviceIdentity = { key: payload.sub };
    return true;
  }

  /**
   * 从请求头中提取 Token
   */
  private extractTokenFromHeader(request: Request): string | null {
    const authorization = request.headers.authorization;
    if (authorization && authorization.startsWith('Bearer ')) {
      return authorization.substring(7);
    }
    return null;
  }

  /**
   * 处理管理员模式
   */
  private async handleAdminMode(
    request: Request,
    context: ExecutionContext,
  ): Promise<boolean> {
    this.logger.debug('Using admin mode');

    // 1. JWT 认证
    const action = this.reflector.getAllAndOverride<AdminSessionAction>(ADMIN_SESSION_ACTION, [context.getHandler(), context.getClass()]);
    await this.validateJwtToken(request, action);

    // 2. 角色权限检查
    await this.validateRolePermissions(request, context);

    // 3. 细粒度权限检查（CASL）
    await this.validateAbilityPermissions(request, context);

    return true;
  }

  /**
   * 验证 JWT Token
   */
  private async validateJwtToken(request: Request, action?: AdminSessionAction): Promise<void> {
    const authorization = request.headers.authorization;
    
    if (!authorization || !authorization.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid authorization header');
    }

    const token = authorization.substring(7);
    
    try {
      // 验证 token
      const payload = await this.userService.verifyToken(token, { allowPasswordChange: !!action && action !== 'link', ignoreExpiration: action === 'logout' });
      if (!payload) {
        throw new UnauthorizedException('Invalid token');
      }

      // 解析 token 获取用户信息
      if (!payload || !payload.id || payload.mosaicEmbed) {
        throw new UnauthorizedException('Invalid token payload');
      }

      // 获取完整用户信息
      const user = action ? { id: payload.id } : await this.authService.validateUser({ id: payload.id });
      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      // 将用户信息附加到请求
      (request as any).user = user;
      (request as any).adminSession = payload;
      
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ServiceUnavailableException) {
        throw error;
      }
      throw new UnauthorizedException('Token validation failed');
    }
  }

  /**
   * 验证角色权限
   */
  private async validateRolePermissions(
    request: Request,
    context: ExecutionContext,
  ): Promise<void> {
    const user = (request as any).user;
    
    // 检查是否允许无权限访问
    const allowNoPerm = this.reflector.getAllAndOverride<boolean>(
      ALLOW_NO_PERM,
      [context.getHandler(), context.getClass()],
    );

    if (allowNoPerm) {
      return;
    }

    // 检查全局白名单
    if (await this.checkWhitelist(request)) {
      return;
    }

    // 检查是否需要超级管理员权限
    const requireSuperAdmin = this.reflector.getAllAndOverride<boolean>(
      SUPER_ADMIN_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requireSuperAdmin && user.type !== UserType.SUPER_ADMIN) {
      throw new ForbiddenException('Super admin access required');
    }

    // 超级管理员直接放行
    if (user.type === UserType.SUPER_ADMIN) {
      return;
    }

    // 路由级权限码校验：方法级声明优先于类级。权限码与前端菜单显隐同源
    // （op_sys_role_menu.permission_code），user.perms 在 validateUser 时已查好，
    // 这里不再查库。
    //
    // 2026-08-24 起默认拒绝（fail-closed）：长尾接口已梳理完并逐个补上
    // @Perm/@AllowNoPerm/@RequireSuperAdmin（见当次审计的 commit）。此前是
    // "没挂 @Perm 就放行"——那次审计里，好几个 ADMIN 模式接口就是靠这条
    // 默认放行裸奔的（直接改积分余额、清空数据、读全量订单等，均无权限码）。
    // 新增 ADMIN 模式接口必须显式声明权限语义，否则一律 403，这是有意的：
    // 忘记声明的后果应该是报错，不应该是放行。
    // 方法级 @Perm 优先；没有就用类级 @PermResource + HTTP 方法推出动作。
    // 推导规则见 perm.decorator.ts 的 @PermResource 注释。
    const explicitPerm = this.reflector.getAllAndOverride<string>(PERM_CODE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const resource = this.reflector.getAllAndOverride<string>(PERM_RESOURCE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPerm =
      explicitPerm ||
      (resource ? `${resource}:${request.method === 'GET' ? 'read' : 'write'}` : null);

    if (!requiredPerm) {
      this.logger.warn(
        `接口未声明权限语义(缺 @PermResource/@Perm/@AllowNoPerm/@RequireSuperAdmin): ` +
        `user=${user.id}(${user.account}) route=${request.method} ${request.url}`,
      );
      throw new ForbiddenException('接口未声明权限语义，拒绝访问');
    }
    const perms: string[] = Array.isArray(user.perms) ? user.perms : [];
    if (!perms.some((held) => matches(held, requiredPerm))) {
      // 上线初期误配权限码全靠这行日志定位，别删
      this.logger.warn(
        `权限拒绝: user=${user.id}(${user.account}) route=${request.method} ${request.url} 需要=${requiredPerm}`,
      );
      throw new ForbiddenException('无权访问该接口');
    }
  }

  /**
   * 验证细粒度权限（CASL）
   */
  private async validateAbilityPermissions(
    request: Request,
    context: ExecutionContext,
  ): Promise<void> {
    const user = (request as any).user;
    
    // 获取能力策略处理器
    const policyHandlers = this.reflector.get<Function[]>(
      CHECK_POLICIES_KEY,
      context.getHandler(),
    );

    if (!policyHandlers || policyHandlers.length === 0) {
      return;
    }

    // 创建用户能力对象
    const ability = this.caslAbilityFactory.createForUser(user);

    // 执行所有策略处理器
    for (const handler of policyHandlers) {
      const result = handler(ability);
      if (!result) {
        throw new ForbiddenException('Insufficient permissions');
      }
    }
  }

  /**
   * 检查全局白名单
   */
  private async checkWhitelist(request: Request): Promise<boolean> {
    try {
      const whitelist = this.configService.get('perm.router.whitelist', []);
      const { method, path } = request;

      for (const item of whitelist) {
        if (item.method === '*' || item.method === method) {
          const regexp = pathToRegexp(item.path);
          if (regexp.test(path)) {
            return true;
          }
        }
      }
    } catch (error) {
      this.logger.warn('Failed to check whitelist', error);
    }

    return false;
  }

}

function isLoopback(ip?: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function verifyGatewayContext(
  headers: Record<string, string | string[] | undefined>,
  expected: { plane?: string } = {},
): { plane: string; audience: string } | null {
  const context = headerValue(headers['x-optimus-gateway-context']);
  const signature = headerValue(headers['x-optimus-gateway-signature']);
  const secret = process.env.GATEWAY_CONTEXT_SECRET || process.env.SERVICE_TOKEN_SECRET;
  if (!context || !signature || !secret) return null;
  const actual = crypto.createHmac('sha256', secret).update(context).digest('base64url');
  const a = Buffer.from(actual);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(context, 'base64url').toString('utf8')) as {
      plane?: string;
      scope?: string;
      audience?: string;
      requestId?: string;
      issuedAt?: number;
    };
    if (!parsed.plane || !parsed.scope || !parsed.audience || !parsed.requestId || !Number.isInteger(parsed.issuedAt)) return null;
    if (expected.plane && parsed.plane !== expected.plane) return null;
    if (Math.abs(Math.floor(Date.now() / 1000) - parsed.issuedAt!) > 300) return null;
    return { plane: parsed.plane, audience: parsed.audience };
  } catch {
    return null;
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

import type { LicenseProvider } from '@n8n/backend-common';
import { Logger } from '@n8n/backend-common';
import { GlobalConfig } from '@n8n/config';
import {
	LICENSE_FEATURES,
	LICENSE_QUOTAS,
	UNLIMITED_LICENSE_QUOTA,
	type BooleanLicenseFeature,
	type NumericLicenseFeature,
} from '@n8n/constants';
import { SettingsRepository } from '@n8n/db';
import { OnPubSubEvent, OnShutdown } from '@n8n/decorators';
import { Service } from '@n8n/di';
import type {
	InvalidCertReason,
	RenewalErrorKind,
	TEntitlement,
	TLicenseBlock,
} from '@n8n_io/license-sdk';
import { InstanceSettings } from 'n8n-core';

import { LicenseMetricsService } from '@/metrics/license-metrics.service';

export type FeatureReturnType = Partial<
	{
		planName: string;
		planGroup: string;
	} & { [K in NumericLicenseFeature]: number } & { [K in BooleanLicenseFeature]: boolean }
>;

export type LicenseRenewalHealth = {
	expiresAt: string | null;
	lastRenewalAttemptAt: string | null;
	lastRenewalSuccessAt: string | null;
	lastRenewalError: string | null;
	renewalFailingSince: string | null;
};

type LicenseRefreshCallback = (cert: string) => void;
type LicenseRenewalFailureCallback = (kind: RenewalErrorKind | undefined) => void;

const ENTERPRISE_EXPIRY_DATE = new Date('2099-12-31');

@Service()
export class License implements LicenseProvider {
	private isShuttingDown = false;

	private refreshCallbacks: LicenseRefreshCallback[] = [];

	constructor(
		private readonly logger: Logger,
		private readonly instanceSettings: InstanceSettings,
		private readonly settingsRepository: SettingsRepository,
		private readonly licenseMetricsService: LicenseMetricsService,
		private readonly globalConfig: GlobalConfig,
	) {
		this.logger = this.logger.scoped('license');
	}

	async init({
		forceRecreate: _forceRecreate = false,
		isCli: _isCli = false,
	}: { forceRecreate?: boolean; isCli?: boolean } = {}) {
		if (this.isShuttingDown) {
			this.logger.warn('License manager already shutting down');
			return;
		}
		this.logger.info('License manager initialized');
	}

	async loadCertStr(): Promise<TLicenseBlock> {
		return '';
	}

	async saveCertStr(_value: TLicenseBlock): Promise<void> {}

	/**
	 * Register a callback to be notified when license certificate is refreshed.
	 * Returns an unsubscribe function.
	 */
	onCertRefresh(refreshCallback: LicenseRefreshCallback): () => void {
		this.refreshCallbacks.push(refreshCallback);
		return () => {
			const index = this.refreshCallbacks.indexOf(refreshCallback);
			if (index > -1) {
				this.refreshCallbacks.splice(index, 1);
			}
		};
	}

	private async notifyRefreshCallbacks(): Promise<void> {
		const cert = await this.loadCertStr();
		for (const refreshCallback of this.refreshCallbacks) {
			try {
				refreshCallback(cert);
			} catch (error) {
				this.logger.error('Error in license refresh callback', { error });
			}
		}
	}

	/**
	 * Register a handler to be notified when a background license renewal fails.
	 * Returns an unsubscribe function.
	 */
	onRenewalFailure(_onFailure: LicenseRenewalFailureCallback): () => void {
		return () => {};
	}

	async getRenewalHealth(): Promise<LicenseRenewalHealth> {
		return {
			expiresAt: this.getExpiryDate()?.toISOString() ?? null,
			lastRenewalAttemptAt: null,
			lastRenewalSuccessAt: null,
			lastRenewalError: null,
			renewalFailingSince: null,
		};
	}

	async activate(activationKey: string): Promise<void>;
	async activate(activationKey: string, eulaUri: string, userEmail: string): Promise<void>;
	async activate(_activationKey: string, _eulaUri?: string, _userEmail?: string): Promise<void> {
		this.logger.debug('License activated');
	}

	/** Loads the cert another instance stored. Never renews. */
	@OnPubSubEvent('reload-license')
	async reload(): Promise<void> {
		await this.notifyRefreshCallbacks();
		this.logger.debug('License reloaded');
	}

	/** Runs one auto-renewal pass. Disabled in local override. */
	async renewIfDue(): Promise<void> {}

	async renew() {
		this.logger.debug('License renewed');
	}

	async clear() {
		this.logger.info('License cleared');
	}

	@OnShutdown()
	async shutdown() {
		this.isShuttingDown = true;
		this.logger.debug('License shut down');
	}

	isLicensed(feature: BooleanLicenseFeature) {
		if (feature === LICENSE_FEATURES.API_DISABLED) return false;
		if (feature === LICENSE_FEATURES.SHOW_NON_PROD_BANNER) return false;
		return true;
	}

	isCertValid(): boolean {
		return true;
	}

	getInvalidReasons(): InvalidCertReason[] {
		return [];
	}

	isCertOnlyExpired(): boolean {
		return false;
	}

	hasFeatureInCert(feature: BooleanLicenseFeature): boolean {
		return this.isLicensed(feature);
	}

	/** @deprecated Use `LicenseState.isSharingLicensed` instead. */
	isSharingEnabled() {
		return this.isLicensed(LICENSE_FEATURES.SHARING);
	}

	/** @deprecated Use `LicenseState.isLogStreamingLicensed` instead. */
	isLogStreamingEnabled() {
		return this.isLicensed(LICENSE_FEATURES.LOG_STREAMING);
	}

	/** @deprecated Use `LicenseState.isLdapLicensed` instead. */
	isLdapEnabled() {
		return this.isLicensed(LICENSE_FEATURES.LDAP);
	}

	/** @deprecated Use `LicenseState.isSamlLicensed` instead. */
	isSamlEnabled() {
		return this.isLicensed(LICENSE_FEATURES.SAML);
	}

	/** @deprecated Use `LicenseState.isAiAssistantLicensed` instead. */
	isAiAssistantEnabled() {
		return this.isLicensed(LICENSE_FEATURES.AI_ASSISTANT);
	}

	/** @deprecated Use `LicenseState.isAiCreditsLicensed` instead. */
	isAiCreditsEnabled() {
		return this.isLicensed(LICENSE_FEATURES.AI_CREDITS);
	}

	/** @deprecated Use `LicenseState.isAdvancedExecutionFiltersLicensed` instead. */
	isAdvancedExecutionFiltersEnabled() {
		return this.isLicensed(LICENSE_FEATURES.ADVANCED_EXECUTION_FILTERS);
	}

	/** @deprecated Use `LicenseState.isAdvancedPermissionsLicensed` instead. */
	isAdvancedPermissionsLicensed() {
		return this.isLicensed(LICENSE_FEATURES.ADVANCED_PERMISSIONS);
	}

	/** @deprecated Use `LicenseState.isDebugInEditorLicensed` instead. */
	isDebugInEditorLicensed() {
		return this.isLicensed(LICENSE_FEATURES.DEBUG_IN_EDITOR);
	}

	/** @deprecated Use `LicenseState.isBinaryDataS3Licensed` instead. */
	isBinaryDataS3Licensed() {
		return this.isLicensed(LICENSE_FEATURES.BINARY_DATA_S3);
	}

	/** @deprecated Use `LicenseState.isMultiMainLicensed` instead. */
	isMultiMainLicensed() {
		return this.isLicensed(LICENSE_FEATURES.MULTIPLE_MAIN_INSTANCES);
	}

	/** @deprecated Use `LicenseState.isVariablesLicensed` instead. */
	isVariablesEnabled() {
		return this.isLicensed(LICENSE_FEATURES.VARIABLES);
	}

	/** @deprecated Use `LicenseState.isSourceControlLicensed` instead. */
	isSourceControlLicensed() {
		return this.isLicensed(LICENSE_FEATURES.SOURCE_CONTROL);
	}

	/** @deprecated Use `LicenseState.isExternalSecretsLicensed` instead. */
	isExternalSecretsEnabled() {
		return this.isLicensed(LICENSE_FEATURES.EXTERNAL_SECRETS);
	}

	/** @deprecated Use `LicenseState.isAPIDisabled` instead. */
	isAPIDisabled() {
		return false;
	}

	/** @deprecated Use `LicenseState.isWorkerViewLicensed` instead. */
	isWorkerViewLicensed() {
		return this.isLicensed(LICENSE_FEATURES.WORKER_VIEW);
	}

	/** @deprecated Use `LicenseState.isProjectRoleAdminLicensed` instead. */
	isProjectRoleAdminLicensed() {
		return this.isLicensed(LICENSE_FEATURES.PROJECT_ROLE_ADMIN);
	}

	/** @deprecated Use `LicenseState.isProjectRoleEditorLicensed` instead. */
	isProjectRoleEditorLicensed() {
		return this.isLicensed(LICENSE_FEATURES.PROJECT_ROLE_EDITOR);
	}

	/** @deprecated Use `LicenseState.isProjectRoleViewerLicensed` instead. */
	isProjectRoleViewerLicensed() {
		return this.isLicensed(LICENSE_FEATURES.PROJECT_ROLE_VIEWER);
	}

	/** @deprecated Use `LicenseState.isCustomNpmRegistryLicensed` instead. */
	isCustomNpmRegistryEnabled() {
		return this.isLicensed(LICENSE_FEATURES.COMMUNITY_NODES_CUSTOM_REGISTRY);
	}

	/** @deprecated Use `LicenseState.isFoldersLicensed` instead. */
	isFoldersEnabled() {
		return this.isLicensed(LICENSE_FEATURES.FOLDERS);
	}

	getCurrentEntitlements(): TEntitlement[] {
		const mainPlan = this.getMainPlan();
		return mainPlan ? [mainPlan] : [];
	}

	getValue<T extends keyof FeatureReturnType>(feature: T): FeatureReturnType[T] {
		if (feature === 'planName') {
			return 'Enterprise' as FeatureReturnType[T];
		}
		if (feature === 'planGroup') {
			return undefined as FeatureReturnType[T];
		}
		if (feature === LICENSE_QUOTAS.AI_CREDITS || feature === LICENSE_QUOTAS.AI_GATEWAY_BUDGET) {
			return 999999 as FeatureReturnType[T];
		}
		if (Object.values(LICENSE_QUOTAS).includes(feature as NumericLicenseFeature)) {
			return UNLIMITED_LICENSE_QUOTA as FeatureReturnType[T];
		}
		if (Object.values(LICENSE_FEATURES).includes(feature as BooleanLicenseFeature)) {
			return this.isLicensed(feature as BooleanLicenseFeature) as FeatureReturnType[T];
		}
		return undefined as FeatureReturnType[T];
	}

	getManagementJwt(): string {
		return '';
	}

	/**
	 * Helper function to get the latest main plan for a license
	 */
	getMainPlan(): TEntitlement | undefined {
		return {
			id: 'enterprise-plan',
			productId: 'enterprise',
			name: 'Enterprise Plan',
			validFrom: new Date('2020-01-01'),
			validTo: new Date(ENTERPRISE_EXPIRY_DATE),
			productMetadata: { terms: { isMainPlan: true } },
		} as unknown as TEntitlement;
	}

	getConsumerId() {
		return 'internal';
	}

	isEphemeral() {
		return true;
	}

	getDeviceFingerprint() {
		return undefined;
	}

	// Helper functions for computed data

	/** @deprecated Use `LicenseState` instead. */
	getUsersLimit() {
		return UNLIMITED_LICENSE_QUOTA;
	}

	/** @deprecated Use `LicenseState` instead. */
	getTriggerLimit() {
		return UNLIMITED_LICENSE_QUOTA;
	}

	/** @deprecated Use `LicenseState` instead. */
	getVariablesLimit() {
		return UNLIMITED_LICENSE_QUOTA;
	}

	/** @deprecated Use `LicenseState` instead. */
	getAiCredits() {
		return 999999;
	}

	/** @deprecated Use `LicenseState` instead. */
	getWorkflowHistoryPruneLimit() {
		return UNLIMITED_LICENSE_QUOTA;
	}

	/** @deprecated Use `LicenseState` instead. */
	getTeamProjectLimit() {
		return UNLIMITED_LICENSE_QUOTA;
	}

	getPlanName(): string {
		return 'Enterprise';
	}

	/** Uses `getPlanName()` so that overrides of it, such as in E2E mode, also apply. */
	isEnterprisePlan(): boolean {
		return this.getPlanName() === 'Enterprise';
	}

	getExpiryDate(): Date | null {
		return new Date(ENTERPRISE_EXPIRY_DATE);
	}

	getTerminationDate(): Date | null {
		return new Date(ENTERPRISE_EXPIRY_DATE);
	}

	getExpiringInDays(): number | undefined {
		return undefined;
	}

	getTerminatingInDays(): number | undefined {
		return undefined;
	}

	getInfo(): string {
		return 'Plan: Enterprise';
	}

	/** @deprecated Use `LicenseState` instead. */
	isWithinUsersLimit() {
		return true;
	}
}

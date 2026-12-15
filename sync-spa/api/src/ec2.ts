import {
	DescribeInstancesCommand,
	EC2Client,
	StartInstancesCommand,
	StopInstancesCommand,
} from "@aws-sdk/client-ec2";
import { config } from "./config";

export type PowerState =
	| "pending"
	| "running"
	| "stopping"
	| "stopped"
	| "shutting-down"
	| "terminated"
	| "unknown";

export type InstanceInfo = {
	powerState: PowerState;
	instanceId: string;
	publicIp: string | null;
	publicDns: string | null;
};

let client: EC2Client | null = null;

const ec2 = () => {
	if (!config.aws.accessKeyId || !config.aws.secretAccessKey) {
		throw new Error(
			"AWS credentials are not configured (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY)"
		);
	}
	if (!config.aws.instanceId) {
		throw new Error("EC2_INSTANCE_ID is not set");
	}
	if (!client) {
		client = new EC2Client({
			region: config.aws.region,
			credentials: {
				accessKeyId: config.aws.accessKeyId,
				secretAccessKey: config.aws.secretAccessKey,
			},
		});
	}
	return client;
};

const instanceId = () => config.aws.instanceId;

export const describeInstance = async (): Promise<InstanceInfo> => {
	const out = await ec2().send(
		new DescribeInstancesCommand({ InstanceIds: [instanceId()] })
	);
	const inst = out.Reservations?.[0]?.Instances?.[0];
	const name = inst?.State?.Name ?? "unknown";
	return {
		instanceId: instanceId(),
		powerState: name as PowerState,
		publicIp: inst?.PublicIpAddress ?? null,
		publicDns: inst?.PublicDnsName ?? null,
	};
};

/** @deprecated use describeInstance */
export const describePowerState = describeInstance;

export const startInstance = async (): Promise<InstanceInfo> => {
	const current = await describeInstance();
	if (current.powerState === "running" || current.powerState === "pending") {
		return current;
	}
	await ec2().send(
		new StartInstancesCommand({ InstanceIds: [instanceId()] })
	);
	return describeInstance();
};

export const stopInstance = async (): Promise<InstanceInfo> => {
	const current = await describeInstance();
	if (current.powerState === "stopped" || current.powerState === "stopping") {
		return current;
	}
	await ec2().send(
		new StopInstancesCommand({ InstanceIds: [instanceId()] })
	);
	return describeInstance();
};

declare module "net-snmp" {
  export interface SnmpVarbind {
    oid: string;
    type: number;
    value: unknown;
  }

  export interface SnmpSession {
    close(): void;
    get(
      oids: string[],
      callback: (error: Error | null, varbinds: SnmpVarbind[]) => void,
    ): void;
  }

  export interface SnmpAgent {
    listener: {
      sockets: Record<string, {
        once(event: "listening", listener: () => void): void;
        once(event: "error", listener: (error: Error) => void): void;
        address(): { port: number } | string;
      }>;
    };
    getMib(): {
      registerProvider(provider: {
        name: string;
        type: number;
        oid: string;
        scalarType: number;
        maxAccess: string;
      }): void;
      setScalarValue(name: string, value: unknown): void;
    };
    close(callback?: () => void): void;
  }

  export const Version2c: number;
  export const ObjectType: {
    Boolean: number;
    Integer: number;
    OctetString: number;
    OID: number;
    Counter: number;
    Gauge: number;
    TimeTicks: number;
    Integer32: number;
    Counter32: number;
    Gauge32: number;
    Unsigned32: number;
    Counter64: number;
  };
  export const MibProviderType: { Scalar: number };
  export const MaxAccess: { "read-only": string; "read-write": string };

  export function createSession(
    target: string,
    community: string,
    options: {
      port: number;
      version: number;
      timeout: number;
      retries: number;
      transport: string;
    },
  ): SnmpSession;

  export function isVarbindError(varbind: SnmpVarbind): boolean;

  export function createAgent(
    options: {
      port: number;
      disableAuthorization?: boolean;
      address?: string;
      transport?: string;
    },
    callback: (error: Error | null, data: unknown) => void,
  ): SnmpAgent;
}

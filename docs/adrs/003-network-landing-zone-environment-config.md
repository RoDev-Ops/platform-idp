# ADR-003: Rede de Bancos via Landing Zone + `EnvironmentConfig` + SG Dedicado + `NetworkPolicy`

- **Status:** Aceito
- **Data:** 2026-12-25

## Contexto
Provisionar bancos sem rede configurada faz instâncias AWS RDS caírem na *Default VPC* e impede o funcionamento privado no Google Cloud SQL (`ipv4Enabled: false` exige `privateNetwork`). Por outro lado, exigir que desenvolvedores conheçam IDs de VPC, subnets e Security Groups viola a proposta de *Golden Path*.

## Decisão
1. Separar a fundação de rede em um XRD de plataforma (`NetworkLandingZone` no namespace reservado `idp-network`), provisionando VPCs com CIDRs não sobrepostos (`10.20/16`, `10.21/16`, `10.22/16`), subnets privadas multi-AZ e RDS `SubnetGroup`, publicando automaticamente `EnvironmentConfig`s (`idp-network-aws-<region>`).
2. No GCP, manter `EnvironmentConfig`s regionais (`idp-network-gcp-<region>`) com `privateNetwork` e `allocatedIpRange`.
3. Nas Compositions `RelationalDatabase`, usar `function-environment-configs` (`policy.resolution: Optional`) para injetar a rede automaticamente, criar um EC2 `SecurityGroup` dedicado + regra TCP `5432`/`3306` restrita a `allowedAppCidrs` na AWS, gerar `NetworkPolicy` opt-in (`idp.rodevops.io/db-client: <nome>`) no namespace da app e reforçar com a policy Kyverno `deny-open-db-security-group`.

## Consequências
- Zero exposição de IDs de rede para desenvolvedores.
- Em produção real com VPC pré-existente (ex.: Terraform), basta atualizar os `EnvironmentConfig`s sem alterar nenhuma Composition nem manifesto de app.

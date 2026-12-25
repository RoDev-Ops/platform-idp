# ADR-001: Crossplane v2 Namespaced MRs e `ManagedResourceActivationPolicy` Curada

- **Status:** Aceito
- **Data:** 2026-12-25

## Contexto
Providers Upjet completos (especialmente `provider-aws-ec2`) empacotam centenas de CRDs. Em clusters locais (Kind) e até em clusters gerenciados menores, ativar todos os CRDs com o wildcard padrão (`activate: ['*']`) sobrecarrega o `kube-apiserver` (uso excessivo de RAM/CPU para servir OpenAPI).

## Decisão
1. Adotar exclusivamente **Crossplane v2** com XRDs `scope: Namespaced` (`idp.rodevops.io/v1alpha1`) e Managed Resources nativamente namespaced (`*.aws.m.upbound.io`, `*.gcp.m.upbound.io`, `kubernetes.m.crossplane.io`).
2. Manter uma `ManagedResourceActivationPolicy` curada (`crossplane/cloud/mrap-idp.yaml`), aplicada **antes** dos providers no `scripts/bootstrap-cluster.sh`, ativando apenas os 17 CRDs realmente usados pela plataforma (S3, RDS, EC2 VPC/Subnet/SG, Cloud SQL e Kubernetes).

## Consequências
- Isolamento natural por namespace (`{serviço}-{ambiente}`) sem colisões entre times.
- Consumo controlado de memória no `kube-apiserver` e bootstrap rápido.
- Ao adicionar um novo tipo de recurso cloud à plataforma, o CRD correspondente deve ser incluído explicitamente em `crossplane/cloud/mrap-idp.yaml`.

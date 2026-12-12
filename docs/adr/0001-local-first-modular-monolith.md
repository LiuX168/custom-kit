# ADR-0001: 采用本地优先的模块化单体架构

- **状态**: 已采纳 (Accepted)
- **日期**: 2026-12-11

## 背景

`custom-kit` 前期面向个人求职自用，后期计划开源。如果一开始就引入微服务、PostgreSQL、Redis、独立向量数据库，会大幅提高本地部署门槛和维护成本，且违背闭源项目“本地优先”的隐私诉求。

## 决策

1. **后端采用模块化单体（Modular Monolith）**：基于 Python 3.12 + FastAPI，内部通过 `routers / services / pipelines / domain / repositories / infrastructure` 严格分层。
2. **默认零中间件存储**：使用 SQLite + SQLAlchemy 2.0 + Alembic 管理持久化数据，用户克隆仓库后无需额外安装数据库服务即可启动。
3. **平滑演进能力**：通过 Repository 抽象隔离 SQLAlchemy，未来若面向团队或云端部署，可通过修改 `CK_DATABASE_URL` 迁移至 PostgreSQL。

## 影响

- **正面**：30 秒内完成本地初始化；单元测试使用内存 SQLite，执行极快；开源贡献者容易理解全貌。
- **权衡**：并发写入吞吐受 SQLite 限制（对单人本地工作台完全足够，且启用 WAL 模式缓解读写锁争用）。

import type { Reporter } from '@playwright/test/reporter';
import * as fs from 'fs';
import * as path from 'path';
import { analyzeFailure } from '../helpers/claude-generator';

interface AllureResult {
  uuid: string;
  name: string;
  status: string;
  statusDetails?: { message?: string; trace?: string };
  attachments?: { name: string; source: string; type: string }[];
}

interface ReporterOptions {
  outputFolder?: string;
}

/**
 * Post-processes allure-playwright's output after the run: for every failed
 * or broken result, asks Claude to diagnose it and attaches the diagnosis to
 * that test's Allure result. Must run after allure-playwright in the
 * `reporter` array so the result files already exist.
 */
export default class ClaudeFailureAnalysisReporter implements Reporter {
  private readonly outputFolder: string;

  constructor(options: ReporterOptions = {}) {
    this.outputFolder = options.outputFolder ?? 'allure-results';
  }

  async onEnd(): Promise<void> {
    if (!process.env.ANTHROPIC_API_KEY) return;

    const dir = path.resolve(process.cwd(), this.outputFolder);
    if (!fs.existsSync(dir)) return;

    const resultFiles = fs.readdirSync(dir).filter((f) => f.endsWith('-result.json'));

    for (const file of resultFiles) {
      const filePath = path.join(dir, file);
      let result: AllureResult;
      try {
        result = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      } catch {
        continue;
      }

      if (result.status !== 'failed' && result.status !== 'broken') continue;

      const errorMessage =
        result.statusDetails?.message ?? result.statusDetails?.trace ?? 'Unknown error';

      try {
        const analysis = await analyzeFailure(result.name, errorMessage);

        const attachmentFile = `${result.uuid}-claude-analysis-attachment.json`;
        fs.writeFileSync(path.join(dir, attachmentFile), JSON.stringify(analysis, null, 2));

        result.attachments = result.attachments ?? [];
        result.attachments.push({
          name: 'Claude Failure Analysis',
          source: attachmentFile,
          type: 'application/json',
        });

        fs.writeFileSync(filePath, JSON.stringify(result, null, 2));
      } catch (err) {
        console.warn(
          `Claude failure analysis skipped for "${result.name}": ${(err as Error).message}`
        );
      }
    }
  }
}

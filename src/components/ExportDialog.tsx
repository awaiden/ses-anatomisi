import { Button } from "@ui-sdk/react/button";
import { useDictionary } from "dialexjs/react";
import type studioDict from "../studio.content";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
  ProgressValue,
} from "@ui-sdk/react/progress";

export interface ExportDialogProps {
  open: boolean;
  progress: number;
  onCancel: () => void;
  statusText?: string;
}

export function ExportDialog({
  open,
  progress,
  onCancel,
  statusText,
}: ExportDialogProps) {
  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");
  const clampedProgress = Math.max(
    0,
    Math.min(100, Number.isFinite(progress) ? progress : 0),
  );

  return (
    <Dialog
      open={open}
      closeOnOutsidePress={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCancel();
        }
      }}
    >
      <DialogBackdrop className="export-dialog-backdrop" />
      <DialogContent className="export-dialog-content">
        <DialogTitle className="export-dialog-title">{dict.exportDialog.title}</DialogTitle>
        <DialogDescription className="export-dialog-description">
          {statusText ?? dict.exportDialog.defaultStatus}
        </DialogDescription>
        <Progress
          className="export-progress"
          value={clampedProgress}
          min={0}
          max={100}
        >
          <div className="export-progress-header">
            <ProgressLabel className="export-progress-label">
              {dict.exportDialog.progress}
            </ProgressLabel>
            <ProgressValue className="export-progress-value" />
          </div>
          <ProgressTrack className="export-progress-track">
            <ProgressIndicator className="export-progress-indicator" />
          </ProgressTrack>
        </Progress>
        <div className="export-dialog-actions">
          <Button className="export-cancel-btn" onClick={onCancel}>
            {dict.exportDialog.cancel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

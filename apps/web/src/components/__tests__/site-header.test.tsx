import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SiteShellHeader } from "../site-header";

describe("SiteShellHeader", () => {
  it("renders demo banner and toggles accessible mobile navigation", () => {
    render(<SiteShellHeader />);

    expect(
      screen.getByText(/Portfolio Demo — No real payments, live charges, or real KYC data/i),
    ).toBeInTheDocument();

    const menuButton = screen.getByRole("button", { name: /open navigation menu/i });
    expect(menuButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(menuButton);
    expect(screen.getByRole("button", { name: /close navigation menu/i })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("navigation", { name: /mobile navigation/i })).toBeInTheDocument();
  });
});
